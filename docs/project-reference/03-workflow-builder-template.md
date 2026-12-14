# Vercel Workflow Builder Template

مخزن: https://github.com/vercel-labs/workflow-builder-template

## اجزای قابل اقتباس

- Plugin Registry: https://github.com/vercel-labs/workflow-builder-template/blob/main/plugins/registry.ts
- Condition evaluator: https://github.com/vercel-labs/workflow-builder-template/blob/main/lib/condition-evaluator.ts
- Condition validator: https://github.com/vercel-labs/workflow-builder-template/blob/main/lib/condition-validator.ts
- Workflow UI: https://github.com/vercel-labs/workflow-builder-template/tree/main/components/workflow
- Code generation: https://github.com/vercel-labs/workflow-builder-template/blob/main/lib/workflow-codegen.ts
- Plugin discovery: https://github.com/vercel-labs/workflow-builder-template/blob/main/scripts/discover-plugins.ts

## نمونهٔ قرارداد افزونه

    type NewsPlugin = {
      id: string;
      category: "source" | "transform" | "destination";
      configSchema: JSONSchema;
      input: string[];
      output: string[];
      capability: string[];
      validate(config: unknown, context: ProjectContext): ValidationIssue[];
      execute(context: NodeContext): Promise<NodeResult>;
    };

نمونهٔ RSS: id برابر source.rss، ورودی خالی، خروجی article.title/article.body/article.url/article.media، capability برابر network.fetch-public-url، config schema مخصوص RSS، سپس validate و execute.

این قرارداد مفهومی است. با NodeHandler و config فعلی تطبیق بده. نوع دوم plugin system نساز اگر registry جاری قابل توسعه است.

## مرز اقتباس

کل template، schema، auth یا executor را یک‌باره کپی نکن. موتور News Desk نسخهٔ workflow، snapshot، retry و تحویل خبر دارد. مخزن بررسی‌شده Apache-2.0 بود. فایل‌های اقتباس‌شده را مشخص و مجوز وابستگی‌ها را جدا بررسی کن.

مراجع موتور:

- https://github.com/vercel-labs/workflow-builder-template/blob/main/lib/workflow-executor.workflow.ts
- https://github.com/adlerzY/content-engine/blob/main/src/lib/workflow/executor.ts

نسخهٔ dependency workflow در مخزن بررسی‌شده beta بود. API و license را از commit انتخابی دوباره بررسی کن.
