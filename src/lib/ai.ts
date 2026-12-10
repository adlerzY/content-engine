import type { Draft } from "@/lib/types";

function parseJsonText(value: string): unknown {
  const cleaned = value.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "");
  return JSON.parse(cleaned);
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

  const model = process.env.GEMINI_MODEL?.trim() || "gemini-3.8-flash";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt = `You are a careful Persian-language gaming news editor. Create a concise Persian draft from the supplied RSS metadata only. Do not invent facts, dates, patch details, numbers, or quotes. Preserve game names, character names, item names, and technical terms when translating them would reduce clarity. Do not reproduce an article; write a short original summary. Return valid JSON only with exactly these string fields: title_fa, summary_fa.\n\nSOURCE TITLE: ${input.title}\nSOURCE EXCERPT: ${input.excerpt}\nSOURCE URL: ${input.link}`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      contents: [{ parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: "application/json", temperature: 0.25 }
    }),
    signal: AbortSignal.timeout(25_000),
    cache: "no-store"
  });

  const payload = await response.json().catch(() => null) as {
    error?: { message?: string };
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  } | null;

  if (!response.ok) {
    throw new Error(payload?.error?.message || `Gemini returned HTTP ${response.status}`);
  }

  const output = payload?.candidates?.[0]?.content?.parts?.map((part) => part.text || "").join("").trim();
  if (!output) throw new Error("Gemini returned an empty response.");

  const parsed = parseJsonText(output) as { title_fa?: unknown; summary_fa?: unknown };
  const title = typeof parsed.title_fa === "string" ? parsed.title_fa.trim() : "";
  const body = typeof parsed.summary_fa === "string" ? parsed.summary_fa.trim() : "";

  if (!title || !body) throw new Error("Gemini response did not contain title_fa and summary_fa.");
  return { title: title.slice(0, 180), body: body.slice(0, 2_800), mode: "gemini" };
}
