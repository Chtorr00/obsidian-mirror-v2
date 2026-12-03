import * as fs from 'fs';
import * as path from 'path';
import * as yaml from 'js-yaml';
import sharp from 'sharp';

/**
 * ----------------------------------------------------------------------------
 * OBSIDIAN MIRROR MASTER SYNC ENGINE (v2.1)
 * ----------------------------------------------------------------------------
 * Unified Pipeline:
 * 1. Ingest: Auto-scan om_docs/Obsidian Mirror/ for new .md batches.
 * 2. Propagate: Sync from Archive Vault to local project (content/sources).
 * 3. Sync: Harmonize, Extract Meta, Re-index, and Generate lib/data.ts.
 * 4. Finalize: Archive source batch to permanent storage (explicit --finalize).
 * ----------------------------------------------------------------------------
 */

const WORKING_COPY_DIR = path.join(process.cwd(), 'om_docs', 'Obsidian Mirror');
const LOCAL_ARCHIVE_ROOT = process.env.MIRROR_ARCHIVE_ROOT || 'C:\\Users\\markj\\OneDrive\\Documents\\ObsidianArchive\\4 - Published Articles';
const ARCHIVE_VAULT_BATCHES = process.env.MIRROR_BATCH_ROOT || 'C:\\Users\\markj\\OneDrive\\Documents\\ObsidianArchive\\Obsidian Mirror\\';
const PROJECT_SOURCES_DIR = path.join(process.cwd(), 'content', 'sources');
const DATA_PATH = path.join(process.cwd(), 'lib', 'data.ts');
const IMAGE_DIR = path.join(process.cwd(), 'public', 'images');
const IS_CI = process.env.CI === 'true';

const monthMap: Record<string, number> = {
    'January': 1, 'February': 2, 'March': 3, 'April': 4, 'May': 5, 'June': 6,
    'July': 7, 'August': 8, 'September': 9, 'October': 10, 'November': 11, 'December': 12
};

function slugify(text: string): string {
    return text.toString().toLowerCase()
      .replace(/\s+/g, '-')
      .replace(/[^\w-]+/g, '')
      .replace(/--+/g, '-')
      .replace(/^-+/, '')
      .replace(/-+$/, '');
}

/**
 * Extracts source metadata from a text block
 */
function extractSourceMeta(body: string) {
    const lines = body.split('\n');
    let title = "";
    let author = "";
    let pub = "";
    let date = "";
    let url = "";
    let sourceStartIndex = -1;
    let sourceEndIndex = -1;

    for (let i = 0; i < Math.min(lines.length, 30); i++) {
        const rawLine = lines[i].trim().replace(/\r/g, '');
        if (rawLine.match(/https?:\/\//)) {
            url = rawLine.match(/(https?:\/\/[^\s\)\],]+)/)?.[1] || rawLine;
            sourceEndIndex = i;

            let firstLineOfBlock = i;
            for (let j = i - 1; j >= 0; j--) {
                const l = lines[j].trim().replace(/\r/g, '');
                if (l.length === 0) continue;
                if (l.startsWith('#') || l.startsWith('![')) break;
                firstLineOfBlock = j;
                if (j < i - 4) break;
            }
            sourceStartIndex = firstLineOfBlock;
            
            const blockLines = lines.slice(sourceStartIndex, sourceEndIndex).map(l => l.trim().replace(/\r/g, ''));
            
            if (blockLines.length >= 2) {
                const pubDateLine = blockLines[blockLines.length - 1];
                if (pubDateLine.includes(',')) {
                    const parts = pubDateLine.split(',');
                    const lastPart = parts.pop()?.trim() || "";
                    if (lastPart.match(/\d{4}/)) {
                        date = lastPart;
                        pub = parts.join(',').trim();
                    } else {
                        pub = pubDateLine;
                    }
                } else {
                    pub = pubDateLine;
                }

                let authorLine = blockLines[0].replace(/[\*#]/g, '').trim();
                if (authorLine === '---') {
                    // Skip the separator and take the next line if available
                    if (blockLines.length > 1) {
                        authorLine = blockLines[1].replace(/[\*#]/g, '').trim();
                    } else {
                        authorLine = "";
                    }
                }
                if (authorLine.match(/, [Bb]y /)) {
                    const parts = authorLine.split(/, [Bb]y /);
                    title = parts[0].trim();
                    author = parts[1].trim();
                } else if (authorLine.match(/^[Bb]y /)) {
                    author = authorLine.replace(/^[Bb]y /i, '').trim();
                    title = blockLines.length > 2 ? blockLines[0] : "";
                } else {
                    author = authorLine;
                }
            } else if (blockLines.length === 1) {
                author = blockLines[0].replace(/[\*#]/g, '').trim();
            }
            break;
        }
    }

    return {
        meta: { url, title, author, publication: pub, date },
        sourceStartIndex,
        sourceEndIndex
    };
}

function harmonizeContent(content: string): string {
    let body = content;
    body = body.replace(/^[ \t]*(#+ )?(\* )?(\*\*)?Act ([0-9IVX]+)[:.]?[ \t]*([^\r\n\*]+)[ \t]*(\*\*)?[^\r\n]*$/gm, '### Act $4: $5');
    body = body.replace(/^(### Act [0-9IVX]+:[^\n]+)\.?\n([^\n])/gm, '$1\n\n$2');
    body = body.replace(/^#+ (### Act)/gm, '$1');
    return body.trim();
}

/**
 * Splits a file into frontmatter and body
 */
function splitFrontmatter(text: string): { fm: any, body: string } {
    text = text.trim();
    if (!text.startsWith('---')) return { fm: null, body: text };
    const parts = text.split('---');
    // parts[0] is empty, parts[1] is fm, parts[2...] is body
    if (parts.length < 3) return { fm: null, body: text };
    try {
        const fm = yaml.load(parts[1]) as any;
        const body = parts.slice(2).join('---').trim();
        return { fm, body };
    } catch (e) {
        return { fm: null, body: text };
    }
}

/**
 * PHASE 1: Ingestion from om_docs/
 */
function ingestFromWorkingCopy(targetMonth: string, imagesDir?: string) {
    if (IS_CI) return []; // Skip ingestion in CI
    console.log("\n🔍 Phase 1: Discovering new batches in om_docs...");
    if (!fs.existsSync(WORKING_COPY_DIR)) {
        console.warn(`⚠️ Working copy directory not found: ${WORKING_COPY_DIR}`);
        return [];
    }

    const batches = fs.readdirSync(WORKING_COPY_DIR).filter(f => f.endsWith('.md'));
    if (batches.length === 0) {
        console.log("  - No new markdown batches found.");
        return [];
    }

    const vaultArticlesDir = path.join(LOCAL_ARCHIVE_ROOT, 'articles');
    if (!fs.existsSync(vaultArticlesDir)) fs.mkdirSync(vaultArticlesDir, { recursive: true });

    for (const batch of batches) {
        console.log(`📥 Ingesting batch: ${batch}`);
        const batchPath = path.join(WORKING_COPY_DIR, batch);
        const sourceContent = fs.readFileSync(batchPath, 'utf-8').replace(/\r\n/g, '\n');
        
        // Fix: Only split on headers that look like article titles (### **Title**)
        // This prevents splitting single articles at sub-headers like "### Sub-title"
        let chunks = sourceContent.split(/\n(?=###\s\*\*)/);
        
        // If there's only one chunk and it's not a bold header at the top,
        // it might still be a single article without that specific header pattern.
        if (chunks.length === 1 && !chunks[0].trim().startsWith('### **')) {
            // Treat the whole file as one article if no internal titles are found
            console.log(`  - ${batch} treated as single article.`);
        }


        for (let chunk of chunks) {
            chunk = chunk.trim();
            if (chunk.length < 100) continue;

            const { fm: existingFm, body: bodyContent } = splitFrontmatter(chunk);
            let title = existingFm?.title || "Unknown Title";

            // Fallback to header search if no title in frontmatter
            if (title === "Unknown Title") {
                const lines = bodyContent.split('\n');
                const titleLine = lines.find(l => l.startsWith('#'));
                if (titleLine) {
                    title = titleLine.replace(/^#+\s+/, '').replace(/\*\*/g, '').trim();
                }
            }

            // Final fallback for single articles: use filename
            if (title === "Unknown Title" && chunks.length === 1) {
                title = batch.replace(/\.md$/, '');
            }

            const slug = slugify(title);
            const outPath = path.join(vaultArticlesDir, `${slug}.md`);

            let matchedImage = existingFm?.image || "";
            if (!matchedImage && imagesDir && fs.existsSync(imagesDir)) {
                const possibleImages = fs.readdirSync(imagesDir);
                const titleTokens = title.toLowerCase().split(/\s+/).filter(t => t.length > 3);
                const match = possibleImages.find(img => {
                    const lowerImg = img.toLowerCase();
                    return titleTokens.some(token => lowerImg.includes(token));
                });
                
                if (match) {
                    const dest = path.join(IMAGE_DIR, match);
                    if (!fs.existsSync(dest)) fs.copyFileSync(path.join(imagesDir, match), dest);
                    matchedImage = `/images/${match}`;
                }
            }

            const frontmatter = {
                ...(existingFm || {}),
                title,
                primary: existingFm?.primary || 'General',
                secondary: existingFm?.secondary || [],
                image: matchedImage,
                month: existingFm?.month || targetMonth,
                status: existingFm?.status || 'published',
                source_meta: existingFm?.source_meta || { url: '', title: '', author: '', date: '', publication: '' }
            };

            const finalContent = `---\n${yaml.dump(frontmatter)}---\n${bodyContent}`;
            if (!fs.existsSync(outPath)) {
                fs.writeFileSync(outPath, finalContent);
                console.log(`  + Created: ${slug}.md in Archive Vault`);
            } else {
                // If it's a batch chunk, we might want to overwrite if the content changed,
                // but for now we follow the "don't overwrite" rule to be safe.
                console.log(`  ~ Skipping: ${slug}.md (already in Archive Vault)`);
            }
        }
    }
    return batches;
}

/**
 * Writes a file only if it does not exist or its normalized content has changed.
 * Prevents unnecessary OneDrive and Git filesystem churn across hundreds of files.
 */
function writeFileIfChanged(filePath: string, content: string): boolean {
    if (fs.existsSync(filePath)) {
        const existing = fs.readFileSync(filePath, 'utf-8');
        if (existing.replace(/\r\n/g, '\n') === content.replace(/\r\n/g, '\n')) {
            return false;
        }
    }
    fs.writeFileSync(filePath, content, 'utf-8');
    return true;
}

/**
 * PHASE 2: Propagation to Live Content
 */
async function propagateToLiveContent() {
    console.log("\n📡 Phase 2: Propagating Archive to Live Content...");
    const vaultArticlesDir = path.join(LOCAL_ARCHIVE_ROOT, 'articles');
    const localArticlesDir = path.join(PROJECT_SOURCES_DIR, 'articles');
    const vaultGlossaryDir = path.join(LOCAL_ARCHIVE_ROOT, 'glossary');
    const localGlossaryDir = path.join(PROJECT_SOURCES_DIR, 'glossary');

    if (!fs.existsSync(vaultArticlesDir)) {
        if (!IS_CI) console.error("❌ Master Archive Vault not found!");
        return;
    }

    const articles = fs.readdirSync(vaultArticlesDir).filter(f => f.endsWith('.md'));
    const articleSet = new Set(articles);

    if (!fs.existsSync(localArticlesDir)) {
        fs.mkdirSync(localArticlesDir, { recursive: true });
    } else {
        // Remove only stale files that no longer exist in the Archive Vault
        const localFiles = fs.readdirSync(localArticlesDir);
        for (const f of localFiles) {
            if (!articleSet.has(f)) {
                const fullPath = path.join(localArticlesDir, f);
                if (fs.lstatSync(fullPath).isFile()) {
                    fs.unlinkSync(fullPath);
                }
            }
        }
    }

    let updatedArticles = 0;
    for (const file of articles) {
        let content = fs.readFileSync(path.join(vaultArticlesDir, file), 'utf-8');
        content = content.replace(/(\/images\/[^\s"'`\)]+)\.(png|jpg|jpeg)/gi, '$1.webp');
        if (writeFileIfChanged(path.join(localArticlesDir, file), content)) {
            updatedArticles++;
        }
    }

    if (fs.existsSync(vaultGlossaryDir)) {
        const glossary = fs.readdirSync(vaultGlossaryDir).filter(f => f.endsWith('.md'));
        const glossarySet = new Set(glossary);
        if (!fs.existsSync(localGlossaryDir)) {
            fs.mkdirSync(localGlossaryDir, { recursive: true });
        } else {
            const localG = fs.readdirSync(localGlossaryDir);
            for (const f of localG) {
                if (!glossarySet.has(f)) {
                    const fullPath = path.join(localGlossaryDir, f);
                    if (fs.lstatSync(fullPath).isFile()) {
                        fs.unlinkSync(fullPath);
                    }
                }
            }
        }
        for (const file of glossary) {
            const gContent = fs.readFileSync(path.join(vaultGlossaryDir, file), 'utf-8');
            writeFileIfChanged(path.join(localGlossaryDir, file), gContent);
        }
    }

    // Propagate Images (auto-convert to WebP with max 1600px width)
    const vaultImagesDir = path.join(LOCAL_ARCHIVE_ROOT, 'images');
    if (fs.existsSync(vaultImagesDir)) {
        if (!fs.existsSync(IMAGE_DIR)) {
            fs.mkdirSync(IMAGE_DIR, { recursive: true });
        }
        const images = fs.readdirSync(vaultImagesDir).filter(f => 
            f.endsWith('.png') || f.endsWith('.jpg') || f.endsWith('.jpeg') || f.endsWith('.webp')
        );
        let imageCount = 0;
        for (const file of images) {
            const ext = path.extname(file).toLowerCase();
            const base = path.basename(file, ext);
            const webpDest = path.join(IMAGE_DIR, `${base}.webp`);
            
            if (ext === '.webp') {
                if (!fs.existsSync(webpDest)) {
                    fs.copyFileSync(path.join(vaultImagesDir, file), webpDest);
                    imageCount++;
                }
            } else {
                if (!fs.existsSync(webpDest)) {
                    try {
                        await sharp(path.join(vaultImagesDir, file))
                            .resize({ width: 1600, withoutEnlargement: true })
                            .webp({ quality: 82, effort: 4 })
                            .toFile(webpDest);
                        imageCount++;
                    } catch (err) {
                        const directDest = path.join(IMAGE_DIR, file);
                        if (!fs.existsSync(directDest)) {
                            fs.copyFileSync(path.join(vaultImagesDir, file), directDest);
                            imageCount++;
                        }
                    }
                }
                // Remove any unoptimized duplicate .png/.jpg in public/images/ once .webp exists
                const rawDuplicate = path.join(IMAGE_DIR, file);
                if (fs.existsSync(webpDest) && fs.existsSync(rawDuplicate)) {
                    try { fs.unlinkSync(rawDuplicate); } catch {}
                }
            }
        }
        if (imageCount > 0) {
            console.log(`  ✓ Synced & optimized ${imageCount} new images to public/images/`);
        }
    }
    console.log(`  ✓ Checked ${articles.length} articles (${updatedArticles} updated in project).`);
}

/**
 * PHASE 3: Synchronization & Data Generation
 */
function syncEngine() {
    console.log("\n🔄 Phase 3: Synchronizing Data Store...");
    const VAULT_DIR = path.join(PROJECT_SOURCES_DIR, 'articles');
    const GLOSSARY_DIR = path.join(PROJECT_SOURCES_DIR, 'glossary');
    const today = new Date().toISOString().split('T')[0];

    if (!fs.existsSync(VAULT_DIR)) return;

    const files = fs.readdirSync(VAULT_DIR).filter(f => f.endsWith('.md'));
    const articles: any[] = [];
    const glossaryEntries: any[] = [];

    for (const filename of files) {
        const filePath = path.join(VAULT_DIR, filename);
        const rawContent = fs.readFileSync(filePath, 'utf-8');
        const parts = rawContent.split('---');
        if (parts.length < 3) {
            console.warn(`  ! Skipping ${filename}: Only ${parts.length} parts found (missing --- delimiters)`);
            continue;
        }

        let frontmatter: any;
        try {
            frontmatter = yaml.load(parts[1]) as any;
        } catch (e) {
            console.error(`  ! Error parsing frontmatter in ${filename}:`, (e as any).message);
            continue;
        }
        if (!frontmatter) {
            console.warn(`  ⚠️ Empty frontmatter in ${filename}. Falling back to empty object.`);
            frontmatter = {};
        }
        // Derive month from publish_date if missing
        if (!frontmatter.month && frontmatter.publish_date) {
            const dateObj = new Date(frontmatter.publish_date);
            if (!isNaN(dateObj.getTime())) {
                const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
                frontmatter.month = months[dateObj.getUTCMonth()];
            }
        }
        let body = parts.slice(2).join('---').trim();
        body = harmonizeContent(body);

        // Metadata Extraction
        const extracted = extractSourceMeta(body);
        const existing = frontmatter.source_meta || {};
        frontmatter.source_meta = {
            url: extracted.meta.url || existing.url || "",
            title: extracted.meta.title || existing.title || "",
            author: extracted.meta.author || existing.author || "",
            date: extracted.meta.date || existing.date || "",
            publication: extracted.meta.publication || existing.publication || ""
        };

        // Metadata Validation Warnings
        const meta = frontmatter.source_meta;
        if (!meta.author) console.warn(`  ⚠️ Missing Author: ${filename}`);
        if (!meta.date) console.warn(`  ⚠️ Missing Date: ${filename}`);

        // Cleanup body
        let bodyLines = body.split('\n');
        if (extracted.sourceStartIndex !== -1 && extracted.sourceEndIndex !== -1) {
            bodyLines.splice(extracted.sourceStartIndex, (extracted.sourceEndIndex - extracted.sourceStartIndex) + 1);
        }
        let cleanBody = bodyLines.join('\n').trim()
            .replace(/^# .*\n(\n)*/m, '')
            .replace(/^!\[.*?\]\(.*?\)(\n)*/m, '')
            .trim();

        // Acts & Refs
        const acts: number[] = [];
        const actMatches = Array.from(cleanBody.matchAll(/### Act ([0-9IVX]+)/g));
        for (const m of actMatches) {
            const r = m[1];
            if (r === 'I') acts.push(1); else if (r === 'II') acts.push(2); else if (r === 'III') acts.push(3); else if (r === 'IV') acts.push(4);
        }
        if (acts.length === 0) acts.push(1);

        const glossaryRefs = Array.from(new Set((cleanBody.match(/\[\[(.*?)\]\]/g) || []).map(m => m.slice(2, -2).trim())));

        // Preview
        let preview = cleanBody.replace(/\[\[(.*?)\]\]/g, '$1').replace(/\[(.*?)\]\(.*?\)/g, '$1').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim();
        if (preview.length > 300) preview = preview.substring(0, 297) + "...";

        articles.push({
            title: frontmatter.title || filename.replace('.md', ''),
            filename,
            primary: frontmatter.primary || "General",
            secondary: frontmatter.secondary || [],
            image: frontmatter.image || (cleanBody.match(/!\[.*?\]\((.*?)\)/)?.[1] || ""),
            acts: [...new Set(acts)].sort((a,b) => a-b),
            preview,
            body: cleanBody,
            month: frontmatter.month || "",
            glossary_refs: glossaryRefs,
            order: frontmatter.order || 0,
            source_meta: frontmatter.source_meta,
            status: frontmatter.status || 'published',
            publish_date: frontmatter.publish_date || "",
            series: frontmatter.series || ""
        });

        const newContent = `---\n${yaml.dump(frontmatter)}---\n${body}`;
        writeFileIfChanged(filePath, newContent);
        // Also update Master Archive only if content actually changed
        const masterPath = path.join(LOCAL_ARCHIVE_ROOT, 'articles', filename);
        if (!IS_CI && fs.existsSync(masterPath)) writeFileIfChanged(masterPath, newContent);
    }

    // Glossary
    if (fs.existsSync(GLOSSARY_DIR)) {
        const gFiles = fs.readdirSync(GLOSSARY_DIR).filter(f => f.endsWith('.md'));
        for (const filename of gFiles) {
            const raw = fs.readFileSync(path.join(GLOSSARY_DIR, filename), 'utf-8');
            const parts = raw.split('---');
            if (parts.length < 3) continue;
            let fm: any;
            try {
                fm = yaml.load(parts[1]) as any;
            } catch (e) {
                console.error(`  ! Error parsing glossary frontmatter in ${filename}:`, (e as any).message);
                continue;
            }
            if (!fm) {
                console.warn(`  ⚠️ Empty glossary frontmatter in ${filename}. Falling back to empty object.`);
                fm = {};
            }
            const b = parts.slice(2).join('---').trim();
            const desc = b.replace(/^# .*\r?\n/m, '').replace(/^\*\*Timeline:\*\* .*\r?\n/m, '').trim();
            let p = desc.replace(/\[\[(.*?)\]\]/g, '$1').replace(/[*_#`>]/g, '').replace(/\s+/g, ' ').trim();
            if (p.length > 250) p = p.substring(0, 247) + "...";
            glossaryEntries.push({ term: fm.term || filename.replace('.md', '').replace(/_/g, ' '), years: fm.years || "", description: desc, preview: p });
        }
    }

    // Sorting & Re-indexing
    articles.sort((a, b) => {
        const getYear = (art: any) => {
            if (art.publish_date) {
                const dateObj = new Date(art.publish_date);
                if (!isNaN(dateObj.getTime())) {
                    return dateObj.getUTCFullYear();
                }
            }
            const match = (art.source_meta?.date || "").match(/\d{4}/);
            if (match) return parseInt(match[0]);
            return ['March', 'April', 'May', 'June'].includes(art.month) ? 2026 : 2025;
        };
        const yearA = getYear(a), yearB = getYear(b);
        if (yearA !== yearB) return yearA - yearB;
        const monthA = monthMap[a.month] || 0, monthB = monthMap[b.month] || 0;
        if (monthA !== monthB) return monthA - monthB;
        if (a.order !== b.order) return (a.order || 0) - (b.order || 0);
        return a.title.localeCompare(b.title);
    });

    articles.forEach((a, i) => {
        const newOrder = i + 1;
        if (a.order !== newOrder) {
            const filePath = path.join(VAULT_DIR, a.filename);
            const content = fs.readFileSync(filePath, 'utf-8');
            fs.writeFileSync(filePath, content.replace(/order:\s*\d+/, `order: ${newOrder}`));
            // Update master too
            const masterPath = path.join(LOCAL_ARCHIVE_ROOT, 'articles', a.filename);
            if (!IS_CI && fs.existsSync(masterPath)) {
                const masterContent = fs.readFileSync(masterPath, 'utf-8');
                fs.writeFileSync(masterPath, masterContent.replace(/order:\s*\d+/, `order: ${newOrder}`));
            }
            a.order = newOrder;
        }
    });

    const filtered = articles.filter(a => {
        if (a.status === 'draft') return false;
        if (!a.publish_date) return true;
        // Normalize to YYYY-MM-DD regardless of whether it's a Date object,
        // an ISO string like "2026-06-16T00:00:00.000Z", or a plain "2026-06-16"
        const dateStr = String(a.publish_date instanceof Date
            ? a.publish_date.toISOString()
            : a.publish_date
        ).split('T')[0];
        return dateStr <= today;
    });
    const dataExport = `export const SYNO_DATA = ${JSON.stringify({ articles: filtered, glossary: glossaryEntries.sort((a,b) => a.term.localeCompare(b.term)) }, null, 2)};\n`;
    fs.writeFileSync(DATA_PATH, dataExport);
    console.log(`✅ Success! Synced ${filtered.length} articles and ${glossaryEntries.length} glossary entries.`);
}

/**
 * PHASE 4: Finalization (Move processed batches)
 */
function finalizeBatches(batches: string[]) {
    if (IS_CI) return; // Skip finalization in CI
    console.log("\n📦 Phase 4: Finalizing source batches...");
    if (!fs.existsSync(ARCHIVE_VAULT_BATCHES)) return;
    for (const batch of batches) {
        const src = path.join(WORKING_COPY_DIR, batch);
        const dest = path.join(ARCHIVE_VAULT_BATCHES, batch);
        if (fs.existsSync(src)) {
            fs.renameSync(src, dest);
            console.log(`  ✓ Archived: ${batch}`);
        }
    }
}

async function main() {
    try {
        const args = process.argv.slice(2);
        const targetMonth = args.find(a => a.startsWith('--month='))?.split('=')[1] || "May";
        const imagesDir = args.find(a => a.startsWith('--images='))?.split('=')[1];
        const shouldFinalize = args.includes('--finalize');

        console.log("🚀 Starting Obsidian Mirror Master Sync (Unified Pipeline)...");
        
        const batches = ingestFromWorkingCopy(targetMonth, imagesDir);
        await propagateToLiveContent();
        syncEngine();
        
        if (shouldFinalize && batches.length > 0) {
            finalizeBatches(batches);
        } else if (batches.length > 0) {
            console.log("\n💡 Note: Source batches were NOT archived. Run with --finalize after Git push to clean up om_docs.");
        }
    } catch (error) {
        console.error("\n❌ CRITICAL SYNC FAILURE:");
        console.error(error);
        process.exit(1);
    }
}

main();
