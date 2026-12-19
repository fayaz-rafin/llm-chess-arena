type OpenRouterChatRole = "system" | "user" | "assistant" | "tool";

type OpenRouterChatMessage = {
  role: OpenRouterChatRole;
  content: string;
};

type OpenRouterChatCompletionParams = {
  model: string;
  messages: OpenRouterChatMessage[];
  temperature?: number;
  max_tokens?: number;
};

export type OpenRouterModelEntry = {
  id: string;
  label?: string;
  provider?: string | null;
};

const OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1";

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const parseJson = (text: string): unknown => {
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

const getOpenRouterApiKey = () => {
  const apiKey = process.env.OPENROUTER_API_KEY?.trim();
  if (!apiKey) {
    throw new Error(
      "Missing OPENROUTER_API_KEY. Please add it to your .env and restart the dev server."
    );
  }
  return apiKey;
};

const getOptionalHeaders = () => {
  const referer = process.env.OPENROUTER_HTTP_REFERER?.trim();
  const title = process.env.OPENROUTER_APP_TITLE?.trim();

  const headers: Record<string, string> = {};
  if (referer) headers["HTTP-Referer"] = referer;
  if (title) headers["X-Title"] = title;
  return headers;
};

export const openRouterChatCompletion = async (
  params: OpenRouterChatCompletionParams
) => {
  const apiKey = getOpenRouterApiKey();
  const endpoint = `${OPENROUTER_BASE_URL}/chat/completions`;

  const response = await fetch(endpoint, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...getOptionalHeaders(),
    },
    body: JSON.stringify({
      model: params.model,
      messages: params.messages,
      temperature: params.temperature ?? 0.1,
      max_tokens: params.max_tokens ?? 500,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  const data = parseJson(text);

  if (!response.ok) {
    const error = isRecord(data) ? data.error : undefined;
    const message =
      (isRecord(error) && typeof error.message === "string" && error.message) ||
      (isRecord(data) && typeof data.message === "string" && data.message) ||
      (text ? text.slice(0, 500) : `OpenRouter responded with ${response.status}.`);
    throw new Error(message);
  }

  const extractText = (payload: unknown): string => {
    const choices = isRecord(payload) ? payload.choices : undefined;
    const choice = Array.isArray(choices) ? choices[0] : undefined;
    const message = isRecord(choice) ? choice.message : undefined;

    const contentCandidate =
      (isRecord(message) ? message.content : undefined) ??
      (isRecord(choice) ? choice.text : undefined) ??
      (isRecord(payload) ? payload.content : undefined);
    if (typeof contentCandidate === "string" && contentCandidate.trim()) {
      return contentCandidate;
    }

    if (isRecord(contentCandidate)) {
      if (typeof contentCandidate.text === "string" && contentCandidate.text.trim()) {
        return contentCandidate.text;
      }
      if (
        isRecord(contentCandidate.text) &&
        typeof contentCandidate.text.value === "string" &&
        contentCandidate.text.value.trim()
      ) {
        return contentCandidate.text.value;
      }
      if (
        typeof contentCandidate.content === "string" &&
        contentCandidate.content.trim()
      ) {
        return contentCandidate.content;
      }
    }

    if (Array.isArray(contentCandidate)) {
      const joined = contentCandidate
        .map((part) => {
          if (!isRecord(part)) return "";
          if (typeof part.text === "string") return part.text;
          if (isRecord(part.text) && typeof part.text.value === "string") {
            return part.text.value;
          }
          if (isRecord(part.text) && typeof part.text.text === "string") {
            return part.text.text;
          }
          if (typeof part.content === "string") return part.content;
          if (isRecord(part.content) && typeof part.content.value === "string") {
            return part.content.value;
          }
          if (typeof part.value === "string") return part.value;
          return "";
        })
        .filter(Boolean)
        .join("");
      if (joined.trim()) return joined;
    }

    const refusal =
      (isRecord(message) ? message.refusal : undefined) ??
      (isRecord(choice) ? choice.refusal : undefined);
    if (typeof refusal === "string" && refusal.trim()) return refusal;

    return "";
  };

  const extracted = extractText(data);
  if (extracted.trim()) {
    return { content: extracted };
  }

  const choices = isRecord(data) ? data.choices : undefined;
  const choice = Array.isArray(choices) ? choices[0] : undefined;
  const finishReason =
    isRecord(choice) && typeof choice.finish_reason === "string"
      ? choice.finish_reason
      : isRecord(choice) && typeof choice.finishReason === "string"
        ? choice.finishReason
        : "unknown";
  const messageKeys =
    isRecord(choice) && isRecord(choice.message)
      ? Object.keys(choice.message).join(", ")
      : "none";

  throw new Error(
    `OpenRouter returned an empty response. finish_reason=${finishReason}. ` +
      `Top-level keys: ${
        data && typeof data === "object" ? Object.keys(data).join(", ") : ""
      }. ` +
      `choice.message keys: ${messageKeys}.`
  );
};

export const fetchOpenRouterModels = async (): Promise<OpenRouterModelEntry[]> => {
  const apiKey = getOpenRouterApiKey();
  const params = new URLSearchParams({ output_modalities: "text" });
  const endpoint = `${OPENROUTER_BASE_URL}/models?${params.toString()}`;

  const response = await fetch(endpoint, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
      ...getOptionalHeaders(),
    },
    cache: "no-store",
    signal: AbortSignal.timeout(15_000),
  });

  const text = await response.text();
  const data = parseJson(text);

  if (!response.ok) {
    const error = isRecord(data) ? data.error : undefined;
    const message =
      (isRecord(error) && typeof error.message === "string" && error.message) ||
      (isRecord(data) && typeof data.message === "string" && data.message) ||
      (text ? text.slice(0, 500) : `OpenRouter responded with ${response.status}.`);
    throw new Error(message);
  }

  const modelsRaw: unknown[] =
    isRecord(data) && Array.isArray(data.data) ? data.data : [];
  const models: OpenRouterModelEntry[] = modelsRaw
    .map((entry): OpenRouterModelEntry | null => {
      if (!isRecord(entry)) return null;
      const id = typeof entry.id === "string" ? entry.id : "";
      if (!id) return null;
      const name =
        typeof entry.name === "string"
          ? entry.name
          : typeof entry.description === "string"
            ? entry.description
            : undefined;
      const provider = typeof id === "string" && id.includes("/") ? id.split("/")[0] : null;
      return { id, label: name, provider };
    })
    .filter((entry): entry is OpenRouterModelEntry => Boolean(entry));

  return models;
};
