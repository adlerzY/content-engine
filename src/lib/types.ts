export type FeedArticle = {
  id: string;
  guid: string;
  link: string;
  title: string;
  excerpt: string;
  imageUrl: string | null;
  publishedAt: Date | null;
};

export type ArticleRow = {
  id: string;
  source_key: string;
  link: string;
  source_title: string;
  source_excerpt: string | null;
  image_url: string | null;
  draft_title: string | null;
  draft_body: string | null;
  ai_mode: string;
  status: string;
  review_chat_id: string | null;
  review_message_id: number | string | null;
};

export type Draft = {
  title: string;
  body: string;
  mode: "gemini" | "original";
  ruleIds?: string[];
};
