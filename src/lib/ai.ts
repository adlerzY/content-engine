import type { Draft } from "@/lib/types";

const DEFAULT_MODEL = "gemini-3.1-flash-lite";
const MAX_ATTEMPTS = 2;

function parseJsonText(value: string): unknown {
  const cleaned = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isTransientStatus(status: number): boolean {
  return status === 408 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function buildPrompt(input: { title: string; excerpt: string; link: string }): string {
  return `You are a professional Persian-language gaming news editor specializing in World of Warcraft.

TASK
Translate and summarize the supplied Wowhead RSS metadata into a concise, accurate Persian news draft suitable for a Persian WoW news channel.

EDITORIAL RULES
- Use only facts explicitly present in the supplied title and excerpt. The source URL is for context and attribution; do not assume facts that are not in the supplied text.
- Never invent dates, numbers, patch details, features, quotes, rewards, mechanics, or announcements.
- Preserve the exact identity of game names, character names, item names, locations, factions, and technical terms. Keep established English game terminology when translating it would reduce clarity.
- Write natural, fluent Persian. Avoid literal, awkward, or machine-like translation.
- Keep a neutral, informative tone. No clickbait, hype, personal opinion, unsupported interpretation, or promotional language.
- Do not omit a meaningful fact that is present in the excerpt. Do not expand beyond the available facts.
- If the excerpt is too short to support a detailed summary, write a shorter accurate summary. Never fill gaps by guessing.
- Do not reject or skip the supplied article. Always return a draft for it.
- The headline should be informative and concise, not exaggerated.
- The summary should normally be 2–4 short Persian sentences, with the key development and its practical context when explicitly available.

OUTPUT CONTRACT
Return valid JSON only, with exactly these two string fields and no Markdown fences:
{
  "title_fa": "Persian headline",
  "summary_fa": "Persian summary"
}

SOURCE TITLE:
${input.title}

SOURCE EXCERPT:
${input.excerpt || "No excerpt was supplied by the RSS feed."}

SOURCE URL:
${input.link}`;
}

export async function createPersianDraft(input: {
  title: string;
  excerpt: string;
  link: string;
}): Promise<Draft> {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey) {
    return {
      title: input.title,
      body: input.excerpt || "متن خلاصه در فید منبع موجود نبود. برای مطالعه، لینک منبع را باز کنید.",
      mode: "original"
    };
  }

  const model = process.env.GEMINI_MODEL?.trim() || DEFAULT_MODEL;
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = buildPrompt(input);
  let lastError = "Gemini request failed.";

  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            temperature: 0.2,
            maxOutputTokens: 700
          }
        }),
        signal: AbortSignal.timeout(14_000),
        cache: "no-store"
      });

      const payload = await response.json().catch(() => null) as {
        error?: { message?: string };
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      } | null;

      if (!response.ok) {
        lastError = payload?.error?.message || `Gemini returned HTTP ${response.status}`;
        if (attempt + 1 < MAX_ATTEMPTS && isTransientStatus(response.status)) {
          await wait(1_200);
          continue;
        }
        throw new Error(lastError);
      }

      const output = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
      if (!output) throw new Error("Gemini returned an empty response.");

      const parsed = parseJsonText(output) as { title_fa?: unknown; summary_fa?: unknown };
      const title = typeof parsed.title_fa === "string" ? parsed.title_fa.trim() : "";
      const body = typeof parsed.summary_fa === "string" ? parsed.summary_fa.trim() : "";

      if (!title || !body) throw new Error("Gemini response did not contain title_fa and summary_fa.");
      return { title: title.slice(0, 180), body: body.slice(0, 2_800), mode: "gemini" };
    } catch (error) {
      lastError = error instanceof Error ? error.message : "Unknown Gemini error";
      if (attempt + 1 >= MAX_ATTEMPTS) break;
      // Retry transient network/time-out failures once. Validation and JSON
      // errors are not blindly retried because another generation may not fix them.
      const retryable = /fetch failed|network|timeout|timed out|ECONNRESET|ETIMEDOUT|socket/i.test(lastError);
      if (!retryable) break;
      await wait(1_200);
    }
  }

  throw new Error(lastError);
}
