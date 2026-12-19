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
  typeof value === "object" && value !== null;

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
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
  }

  if (!response.ok) {
    const payload = isRecord(data) ? data : null;
    const error = payload && isRecord(payload.error) ? payload.error : null;
    const message =
      error?.message ||
      payload?.message ||
      (text ? text.slice(0, 500) : `OpenRouter responded with ${response.status}.`);
    throw new Error(typeof message === "string" ? message : String(message));
  }

  const extractText = (payload: unknown): string => {
    const root = isRecord(payload) ? payload : null;
    const choice =
      Array.isArray(root?.choices) && isRecord(root.choices[0]) ? root.choices[0] : null;
    const message = choice && isRecord(choice.message) ? choice.message : null;

    const contentCandidate = message?.content ?? choice?.text ?? root?.content;
    if (typeof contentCandidate === "string" && contentCandidate.trim()) {
      return contentCandidate;
    }

    if (contentCandidate && typeof contentCandidate === "object" && !Array.isArray(contentCandidate)) {
      const contentObject = contentCandidate as Record<string, unknown>;
      const maybeText = contentObject.text;
      if (typeof maybeText === "string" && maybeText.trim()) return maybeText;
      const maybeValue = isRecord(contentObject.text) ? contentObject.text.value : undefined;
      if (typeof maybeValue === "string" && maybeValue.trim()) return maybeValue;
      const maybeContent = contentObject.content;
      if (typeof maybeContent === "string" && maybeContent.trim()) return maybeContent;
    }

    if (Array.isArray(contentCandidate)) {
      const joined = contentCandidate
        .map((part: unknown) => {
          if (!isRecord(part)) return "";
          if (typeof part.text === "string") return part.text;
          if (isRecord(part.text) && typeof part.text.value === "string") return part.text.value;
          if (isRecord(part.text) && typeof part.text.text === "string") return part.text.text;
          if (typeof part.content === "string") return part.content;
          if (isRecord(part.content) && typeof part.content.value === "string") return part.content.value;
          if (typeof part.value === "string") return part.value;
          return "";
        })
        .filter(Boolean)
        .join("");
      if (joined.trim()) return joined;
    }

    // Refusals / content filters often live here.
    const refusal = message?.refusal ?? choice?.refusal;
    if (typeof refusal === "string" && refusal.trim()) return refusal;

    return "";
  };

  const extracted = extractText(data);
  if (extracted.trim()) {
    return { content: extracted };
  }

  const root = isRecord(data) ? data : null;
  const choice =
    Array.isArray(root?.choices) && isRecord(root.choices[0]) ? root.choices[0] : null;
  const finishReason =
    typeof choice?.finish_reason === "string"
      ? choice.finish_reason
      : typeof choice?.finishReason === "string"
        ? choice.finishReason
        : "unknown";
  const messageKeys =
    choice?.message && typeof choice.message === "object"
      ? Object.keys(choice.message).join(", ")
      : "none";

  throw new Error(
    `OpenRouter returned an empty response. finish_reason=${finishReason}. ` +
      `Top-level keys: ${Object.keys(root || {}).join(", ")}. ` +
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
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
  }

  if (!response.ok) {
    const payload = isRecord(data) ? data : null;
    const error = payload && isRecord(payload.error) ? payload.error : null;
    const message =
      error?.message ||
      payload?.message ||
      (text ? text.slice(0, 500) : `OpenRouter responded with ${response.status}.`);
    throw new Error(typeof message === "string" ? message : String(message));
  }

  const payload = isRecord(data) ? data : null;
  const modelsRaw = Array.isArray(payload?.data) ? payload.data : [];
  const models: OpenRouterModelEntry[] = modelsRaw
    .map((entry: unknown): OpenRouterModelEntry | null => {
      const record = isRecord(entry) ? entry : null;
      const id = typeof record?.id === "string" ? record.id : "";
      if (!id) return null;
      const name =
        typeof record?.name === "string"
          ? record.name
          : typeof record?.description === "string"
            ? record.description
            : undefined;
      const provider = typeof id === "string" && id.includes("/") ? id.split("/")[0] : null;
      return { id, label: name, provider };
    })
    .filter((entry: OpenRouterModelEntry | null): entry is OpenRouterModelEntry =>
      Boolean(entry)
    );

  return models;
};
