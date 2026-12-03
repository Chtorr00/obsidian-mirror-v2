# PROJECT STATE — Obsidian Mirror v2
> Last updated: 2026-11-10 | Maintainer: Mirror Architect (@coder)

## 1. Project Metadata & Anchors
- **Client/Domain**: General / Obsidian Mirror
- **Active Thread ID**: none
- **Status**: 🟢 ACTIVE

## 2. Path Registry (Machine-Parseable)
> Note: `om_config.py` parses paths using `- **KEY**: \`value\``

- **WEB_PROJECT_ROOT**: `C:\Users\markj\OneDrive\Documents\Antigravity\foresight-llm\projects\obsidian-mirror-v2`
- **AI_WORKSPACE**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag`
- **DB_PATH**: `C:\Users\markj\.antigravity\obsidian_mirror\om_processing.db`
- **ENTITY_LEDGER**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag\Entity_Ledger.json`
- **ACTIVE_PERSONA**: `ananke-tau`
- **SYSTEM_PROMPT**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag\personas\ananke-tau\TELOS.md`
- **STYLE_GUIDE**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag\personas\ananke-tau\VISUAL_STYLE.md`
- **LYRA_SYSTEM_PROMPT**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag\personas\ananke-tau\TELOS.md`
- **ACTIVE_CACHE_REF**: `C:\Users\markj\OneDrive\Documents\AI\OMGraphRag\active_cache.ref`
- **VAULT_INTAKE**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\1 - Clippings`
- **INBOX_DIR**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\2 - Essays`
- **STAGING_ARTICLES**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\2 - Essays`
- **STAGING_IMAGES**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\3 - Images`
- **WEBLOG_SOURCES_ARTICLES**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\4 - Published Articles\articles`
- **WEBLOG_SOURCES_IMAGES**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\4 - Published Articles\images`
- **CLIPPINGS_ARCHIVE**: `C:\Users\markj\OneDrive\Documents\ObsidianArchive\4 - Published Articles\clippings_archive`
- **PUBLIC_IMAGES**: `C:\Users\markj\OneDrive\Documents\Antigravity\foresight-llm\projects\obsidian-mirror-v2\public\images`
- **BRIDGE_DIR**: `C:\Users\markj\.antigravity\obsidian_mirror\bridge`

---

## Storage Architecture (Core 4-Folder Obsidian Layout)

| Location | Path | Purpose |
| :--- | :--- | :--- |
| **1 - Clippings** | `ObsidianArchive\1 - Clippings\` | **Working Folder 1 (Pending Clippings).** Full text of clipped `.md` articles pending analysis (with `site_name` and `analyst_note` YAML fields). Retained until batch completion. |
| **2 - Essays** | `ObsidianArchive\2 - Essays\` | **Working Folder 2 (Draft Analysis Essays).** Synthesized Three-Act essays written by OM for the active batch. Retained until batch completion. |
| **3 - Images** | `ObsidianArchive\3 - Images\` | **Working Folder 3 (Essay Illustrations).** Generated `.png` illustrations for the active batch's essays. Retained until batch completion. |
| **4 - Published Articles** | `ObsidianArchive\4 - Published Articles\` | **Permanent Archive (`articles\`, `images\`, `clippings_archive\`, `glossary\`).** `npm run sync` reads from here. |
| **Live Content** | `obsidian-mirror-v2\content\sources\` | Git-tracked mirror of Published Articles. Rebuilt on each `npm run sync`. Used by GitHub Actions. |
| **Working Copy** | `obsidian-mirror-v2\om_docs\Obsidian Mirror\` | Drop zone for raw `.md` batch files (multi-article). Fed directly by `npm run sync` Phase 1 (not the Lyra pipeline). |
| **GraphRAG Workspace** | `AI\OMGraphRag\` | Processing engine, graph database, per-article `.graph.json` files, `master_graph.json`. |
| **Archive Batches** | `ObsidianArchive\Obsidian Mirror\` | Permanent record of processed `.docx` batch files after sync. Write-once. |

---

## Pipeline Architecture

The workflow has **two entry points** depending on article type:

### Entry Point A: Individual Articles (Ananke Tau / Lyra-7 Pipeline)
Used for scout-sourced articles dropped one-by-one into `1 - Clippings`. This is the **primary publishing workflow**.

```
[1 - Clippings]
    ↓  (om_interactive_agent.py sync_vault_intake)
[om_processing.db — PENDING]
    ↓  (get_top_relevant_nodes — pre-scored full ontology + hub-dampened spreading activation)
[Top 50 relevant graph nodes extracted + parse_clipping_metadata(site_name, analyst_note)]
    ↓  (run_node_4_lyra_analysis — TIER_2 as Ananke Tau)
[Three-Act essay saved in 2 - Essays]
    ↓  (run_graphrag_ingestor — TIER_1 organic extraction)
[Per-article .graph.json saved to AI\OMGraphRag\graphs\]
    ↓  (Stage 4 image prompt generation — TIER_2 Visual Director)
[Image prompts cached in DB]
    ↓  [GATE 1: Image Selection — Exit code 10. Resume with --input 1/2/3 after generating image in 3 - Images]
    ↓  [GATE 2: Publish Schedule — Exit code 10. Resume with --input "DONE +N" or "DONE +N PAUSE"]
    ↓  (Stage 5: Essay & Image kept in 2 - Essays / 3 - Images & mirrored to 4 - Published Articles + public/images/*.webp)
[om_processing.db — RESOLVED]
    ↓  (Batch Completion: archive_completed_batch() + om_ledger_merge.merge_graphs())
[1 - Clippings, 2 - Essays, and 3 - Images archived into 4 - Published Articles; master_graph.json updated]
    ↓  (npm run sync — from obsidian-mirror-v2 project root)
[lib/data.ts regenerated → content/sources/ updated → git push]
```

### Entry Point B: Batch `.md` Files (Direct Sync Pipeline)
Used for `.docx`-converted batch files placed in `om_docs\Obsidian Mirror\`. Bypasses the agent — articles are published as-is with basic harmonization.

```
[om_docs\Obsidian Mirror\*.md]
    ↓  (npm run sync — Phase 1: ingestFromWorkingCopy)
[4 - Published Articles\articles\ — split + frontmatter added]
    ↓  (npm run sync — Phase 2: propagateToLiveContent)
[content\sources\articles\ — refreshed]
    ↓  (npm run sync — Phase 3: syncEngine)
[lib\data.ts regenerated]
```

---

## Key Scripts & Entry Points

| Script | Location | Command | Purpose |
| :--- | :--- | :--- | :--- |
| `om_interactive_agent.py` | `AI\OMGraphRag\` | `python om_interactive_agent.py --mode 2 [--input <text>]` | **Primary**: Runs batch processing (HITL). Exits with code 10 at gates. |
| `om_interactive_agent.py` (archive) | `AI\OMGraphRag\` | `python om_interactive_agent.py --archive-batch` | Archives completed working folders (`1 - Clippings`, `2 - Essays`, `3 - Images`) into `4 - Published Articles` and merges the ledger. |
| `om_ledger_merge.py` | `AI\OMGraphRag\` | (called automatically at batch end) | Merges per-article `.graph.json` into `master_graph.json`. |
| `init_registry.py` | `AI\OMGraphRag\` | `python init_registry.py` | Utility: Bulk-registers articles from `om_docs\Obsidian Mirror\` into DB. |
| `sync.ts` | `obsidian-mirror-v2\scripts\` | `npm run sync` | Propagates `4 - Published Articles` → `content\sources` → `lib\data.ts`. Run after pipeline completes. |
| `sync.ts` (finalize) | `obsidian-mirror-v2\scripts\` | `npm run sync -- --finalize` | Same as above, but also archives processed batch files from `om_docs\`. |
| `intake.ts` | `obsidian-mirror-v2\scripts\` | `npm run intake` | Delegates directly to `om_interactive_agent.py --mode 2`. |

---

## The Bridge (Human-in-the-Loop Gates)

The Obsidian Mirror pipeline (default persona: `ananke-tau`, overridable with `--persona lyra-7`) pauses at two points per article, writing prompt files to `C:\Users\markj\.antigravity\obsidian_mirror\bridge\` (and mirroring them to `AI\OMGraphRag\bridge\` for convenience) and exiting with code `10`.

**To respond:** 
- Relaunch the script passing the response via `--input`, e.g., `python om_interactive_agent.py --mode 2 --input "2"`.
- **IMPORTANT**: Do NOT simultaneously write to `bridge_input.txt` and pass `--input`. Using `--input` alone is authoritative and automatically purges any stale `bridge_input.txt`.

| Gate | Prompt File | Valid Responses |
| :--- | :--- | :--- |
| Gate 1 — Image Selection | `PROMPT_SELECTION.md` | `1`, `2`, or `3` (or `PAUSE`) |
| Gate 2 — Publish Schedule | `SUBSTACK_READY.md` | `DONE`, `DONE AUTO`, `DONE +N` (days), `DONE YYYY-MM-DD`, `SKIP`, `PAUSE` (append `PAUSE` to stop after finalizing the current article, e.g. `DONE +3 PAUSE`, or pass `--stop-after`) |

**Current pipeline status:** `C:\Users\markj\.antigravity\obsidian_mirror\bridge\status.md`  
**To abort cleanly:** Pass `PAUSE` via `--input`  
**Lock file:** `C:\Users\markj\.antigravity\obsidian_mirror\bridge\pipeline.lock` — delete manually if a prior run crashed.

---

## Standard Workflow Runbook (Agent Executable)

### Pre-flight checks
1. Confirm articles are present in `VAULT_INTAKE` (`ObsidianArchive\1 - Clippings\`)
2. Confirm no `pipeline.lock` exists in `C:\Users\markj\.antigravity\obsidian_mirror\bridge\`
3. Check `C:\Users\markj\.antigravity\obsidian_mirror\bridge\status.md` to see if a prior run was interrupted

### Step 1 — Run Batch Pipeline (Zero-Timer Event-Driven Loop)
> [!IMPORTANT]
> **Zero-Timer Constraint**: DO NOT use static timers (`schedule`, cron, or sleeps) to poll the pipeline status. Start the script in the background, immediately stop calling tools, and yield control. Antigravity 2.0 will wake you up automatically when the process exits.

1. **Start the pipeline**:
   ```powershell
   cd "C:\Users\markj\OneDrive\Documents\AI\OMGraphRag"
   python om_interactive_agent.py --mode 2
   ```
2. **Handle HITL Gates (Exit Code 10)**:
   - When the script exits with exit code `10`, read the active prompt file in `bridge/` (either `PROMPT_SELECTION.md` or `SUBSTACK_READY.md`).
   - Present the prompt to the user and wait for their choice.
   - At Gate 1, generate the chosen image via the internal `image-generator` subagent and save it to `3 - Images\<slug>.png` before resuming.
   - Resume the script passing the user's response:
     ```powershell
     python om_interactive_agent.py --mode 2 --input "<user_response>"
     ```
   - Stop calling tools and yield control again; repeat until execution exits with code `0`.
3. **Completion**: When the pipeline finishes the batch (exit code `0`), `archive_completed_batch()` and `om_ledger_merge.merge_graphs()` run automatically to move working files into `4 - Published Articles` and consolidate the ledger.

### Step 2 — Sync Mirror Website
```powershell
cd "C:\Users\markj\OneDrive\Documents\Antigravity\foresight-llm\projects\obsidian-mirror-v2"
npm run sync
```
- Propagates finalized articles from `4 - Published Articles` → `content\sources\` → `lib\data.ts`.

### Step 3 — Verify & Deploy
```powershell
npm run dev   # Verify locally at localhost:3000
git add -A
git commit -m "sync: <batch description>"
git push
```
