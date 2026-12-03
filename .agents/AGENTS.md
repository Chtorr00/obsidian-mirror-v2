# Project-Scoped Agent Guidelines (AGENTS.md)

## Loop & Polling Prevention Protocol (Zero-Timer Constraint)

When running the interactive agent pipeline (`om_interactive_agent.py`) or executing shell tasks:

1. **Do NOT Poll Task Status or Schedule Timers**: 
   - Never call `manage_task` with action `status` in a loop, and never run shell loops to wait for a command to finish.
   - **Zero-Timer Constraint**: DO NOT use the `schedule` tool (e.g. 20s or 30s timers) to poll background tasks.

2. **Utilize Reactive Wakeups**:
   - When launching `python om_interactive_agent.py --mode 2`, set `WaitMsBeforeAsync` to `10000`.
   - If the command backgrounds, **immediately stop calling tools and end your turn**. Antigravity will wake you up automatically as soon as the process finishes or pauses at a gate (exit code `10`).

3. **HITL Gate Decisions & Single-Channel Input**:
   - Default persona is `ananke-tau` (unless the user explicitly requests `--persona lyra-7`).
   - At Gate 1 (`PROMPT_SELECTION.md`) and Gate 2 (`SUBSTACK_READY.md`), read the bridge prompt file and present the options clearly to the user.
   - Wait for the user's explicit choice.
   - **Internal Image Generation at Gate 1**: Once the user chooses a prompt (`1`, `2`, or `3`), invoke the internal `image-generator` subagent with that prompt and copy the resulting image into `STAGING_IMAGES` (`C:\Users\markj\OneDrive\Documents\ObsidianArchive\3 - Images\<slug>.png`) before resuming `om_interactive_agent.py`.
   - **Image-Generation Quota Failover**: If the internal `image-generator` subagent fails due to quota or capacity exhaustion (`429` / `RESOURCE_EXHAUSTED`), do NOT silently switch engines. Query the user whether they want to (a) pause and wait for the internal quota reset, or (b) fail over to Gemini API-key image generation by resuming with `--image-engine api` (e.g., `python om_interactive_agent.py --mode 2 --image-engine api --input "<choice>"`).
   - **Pass the user's choice ONLY via `--input "<choice>"`** when relaunching `python om_interactive_agent.py --mode 2 --input "<choice>"`. Do NOT simultaneously write to `bridge_input.txt` and pass `--input`, as `--input` alone is authoritative and automatically purges any stale `bridge_input.txt`.
   - **Stopping After Current Article**: If the user requests to pause after scheduling the current article at Gate 2, append `PAUSE` to the Gate 2 input (e.g., `--input "DONE +3 PAUSE"`) or pass `--stop-after` so the pipeline finalizes the current article and exits immediately without starting the next article.
