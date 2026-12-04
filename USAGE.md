# Usage

One row per agent session. In Gemini CLI, type `/stats` before you quit and copy the input and output tokens. Copilot shows credits instead of tokens: write those in the credits column. The free tier charges nothing, so record what the session **would cost at the provider's published list price**, and note once below the table which price list you used. Leave the cost empty for rows that only show credits.

| Date | Tool | Input tokens | Output tokens | Credits (if no tokens) | List-price cost |
|---|---|---|---|---|---|
| 2026-11-19 | Claude Code (Claude Sonnet 5.5, `claude-sonnet-5-5`) - Build Slice 1 | Current Session: 5% used | This Week: 1% | | |
| 2026-12-01 | Claude Code (Claude Sonnet 5.5, `claude-sonnet-5-5`) - Build Slice 2,3,4 | Current Session: 30% used | This Week: 50% | | |
| 2026-11-03 | Claude Code (Claude Sonnet 5.5, `claude-sonnet-5-5`) - Build Slice 2,3,4 | Current Session: 52% used | This Week: 26% | | |

Not Gemini: this project was built with Claude Code, so there is no Gemini `/stats` output. Claude Code reports usage through `/cost` (or `/usage`); the token counts and cost for the row above come from there. The cost is calculated at Anthropic's published list price for Claude Sonnet 5.5 (input and output tokens priced separately, from anthropic.com/pricing).
