export const articleTopics = ["work", "industry", "other"] as const;
export type ArticleTopic = (typeof articleTopics)[number];
export type TopicSource = "grok" | "human";

export const TOPIC_CLASSIFY_MODEL = "grok-4.3";
const CLASSIFY_TIMEOUT_MS = 20_000;
const EXCERPT_CHARS = 1200;

export interface ClassifyTopicInput {
  title: string;
  tagline?: string;
  sourceName?: string;
  text?: string;
}

export function isArticleTopic(value: unknown): value is ArticleTopic {
  return articleTopics.some((topic) => topic === value);
}

export function parseArticleTopic(value: unknown): ArticleTopic | undefined {
  if (typeof value !== "string") return undefined;
  const normalized = value.trim().toLowerCase();
  return isArticleTopic(normalized) ? normalized : undefined;
}

export function topicLabel(topic: ArticleTopic | undefined): string {
  if (topic === "work") return "Work";
  if (topic === "industry") return "Industry";
  if (topic === "other") return "Other";
  return "Unlabeled";
}

export async function classifyArticleTopic(
  input: ClassifyTopicInput,
  options: { apiKey?: string; fetchImpl?: typeof fetch } = {},
): Promise<ArticleTopic> {
  const apiKey = options.apiKey ?? process.env.XAI_API_KEY?.trim();
  if (!apiKey) return "other";
  const excerpt = String(input.text ?? "").replace(/\s+/g, " ").trim().slice(0, EXCERPT_CHARS);
  const prompt = [
    "Label this article as exactly one of: work, industry, other.",
    "work: mainly about doing the job, including agent infrastructure, evals, FDE, hiring, interviews, or career method.",
    "industry: labs, models, policy, chips, and markets.",
    "other: culture, politics, holiday notes, and anything that is not work or industry.",
    "Reply with only the label.",
    `Title: ${input.title}`,
    input.tagline ? `Tagline: ${input.tagline}` : "",
    input.sourceName ? `Source: ${input.sourceName}` : "",
    excerpt ? `Excerpt: ${excerpt}` : "",
  ].filter(Boolean).join("\n");

  try {
    const response = await (options.fetchImpl ?? fetch)("https://api.x.ai/v1/chat/completions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model: TOPIC_CLASSIFY_MODEL,
        temperature: 0,
        messages: [{ role: "user", content: prompt }],
      }),
      signal: AbortSignal.timeout(CLASSIFY_TIMEOUT_MS),
    });
    if (!response.ok) return "other";
    const body = await response.json() as { choices?: Array<{ message?: { content?: string } }> };
    const content = String(body.choices?.[0]?.message?.content ?? "");
    const match = content.toLowerCase().match(/\b(work|industry|other)\b/);
    return parseArticleTopic(match?.[1]) ?? "other";
  } catch {
    return "other";
  }
}

export async function labelArticleTopic(
  input: ClassifyTopicInput,
  classify: (input: ClassifyTopicInput) => Promise<ArticleTopic> = classifyArticleTopic,
): Promise<{ topic: ArticleTopic; topicSource: TopicSource }> {
  try {
    const topic = parseArticleTopic(await classify(input)) ?? "other";
    return { topic, topicSource: "grok" };
  } catch {
    return { topic: "other", topicSource: "grok" };
  }
}
