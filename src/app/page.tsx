import Link from "next/link";
import { Icon } from "@/components/icons";

const projects = [
  {
    name: "Content Engine",
    description: "گردآوری خبر، تولید پیش‌نویس فارسی و بازبینی پیش از انتشار.",
    status: "Active",
    href: "/desk",
    category: "NEWS AUTOMATION",
    links: [
      { label: "میز خبر", href: "/desk" },
      { label: "منابع خبری", href: "/desk/sources" },
      { label: "مدل‌های AI", href: "/desk/models" },
      { label: "مقصدها و دسترسی‌ها", href: "/desk/control" }
    ]
  }
];

export default function Home() {
  return (
    <div className="ce-home">
      <header className="ce-home-bar">
        <div className="ce-home-bar-in">
          <span className="ce-home-brand">
            <span className="ce-logo">PW</span>
            Personal Workspace
          </span>
          <span className="ce-kicker">Workspace</span>
        </div>
      </header>

      <main className="ce-home-main">
        <div className="ce-home-head">
          <div>
            <h1>Projects</h1>
            <p>پروژه‌ها و ابزارهای فعال در یک نگاه.</p>
          </div>
          <span className="ce-home-count">{String(projects.length).padStart(2, "0")} PROJECT</span>
        </div>

        <section className="ce-home-grid" aria-label="پروژه‌ها">
          {projects.map((project) => (
            <article className="ce-project" key={project.name}>
              <div className="ce-project-top">
                <span className="ce-project-icon">CE</span>
                <span className="ce-badge" data-tone="ok"><i className="ce-dot" />{project.status}</span>
              </div>
              <div>
                <h2><Link href={project.href}>{project.name}</Link></h2>
                <p className="ce-project-desc">{project.description}</p>
              </div>
              <div className="ce-project-meta">
                <span className="ce-mono">{project.category}</span>
                <span>{project.links.length} بخش</span>
              </div>
              <div className="ce-project-links">
                {project.links.map((item) => (
                  <Link href={item.href} key={item.href}>{item.label}<Icon name="external" size={11} /></Link>
                ))}
              </div>
              <div className="ce-project-open">
                <span>باز کردن پروژه</span>
                <Icon name="forward" size={15} />
              </div>
            </article>
          ))}
          <div className="ce-project-add">
            <span><Icon name="plus" size={16} /></span>
            <strong>پروژه بعدی</strong>
            <small>بعداً می‌توانی ابزارهای دیگر را اینجا اضافه کنی.</small>
          </div>
        </section>
      </main>
    </div>
  );
}