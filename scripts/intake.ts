import * as fs from 'fs';
import * as path from 'path';
import { execSync } from 'child_process';

const VAULT_INTAKE_DIR = 'C:\\Users\\markj\\OneDrive\\Documents\\ObsidianArchive\\1 - Clippings';
const GRAPH_RAG_DIR = 'C:\\Users\\markj\\OneDrive\\Documents\\AI\\OMGraphRag';

async function main() {
    console.log("🚀 Starting Obsidian Mirror Intake Bridge...");

    // 1. Verify Vault Intake directory exists (do NOT move files to om_docs or wipe bridge/)
    if (!fs.existsSync(VAULT_INTAKE_DIR)) {
        console.error(`❌ Vault intake directory not found: ${VAULT_INTAKE_DIR}`);
        return;
    }

    const files = fs.readdirSync(VAULT_INTAKE_DIR).filter(f => f.endsWith('.md'));
    console.log(`📦 Found ${files.length} article(s) in Vault Intake. Delegating to om_interactive_agent.py...`);

    // 2. Trigger Interactive Batch Session directly (sync_vault_intake handles registration natively)
    console.log("\n🎭 Starting Ingestion Session (Artifact Bridge Mode)...");
    try {
        execSync(`python -u om_interactive_agent.py --mode 2`, { cwd: GRAPH_RAG_DIR, stdio: 'inherit' });
        console.log("✅ Ingestion session completed.");
    } catch (error: any) {
        if (error && error.status === 10) {
            console.log("⏸️ Pipeline paused at HITL Gate (exit code 10). Awaiting operator input via --input.");
        } else {
            console.error("❌ Ingestion session exited with an error.");
        }
    }
}

main();
