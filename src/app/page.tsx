import Link from "next/link";

const projects = [
  {
    name: "Content Engine",
    description: "گردآوری خبر، تولید پیش‌نویس فارسی و بازبینی پیش از انتشار.",
    status: "ACTIVE",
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
    <main className="projects-page" dir="rtl">
      <header className="projects-header">
        <div>
          <span className="projects-eyebrow">PERSONAL WORKSPACE</span>
          <h1>Projects</h1>
          <p>پروژه‌ها و ابزارهای فعال در یک نگاه.</p>
        </div>
        <span className="projects-count">{String(projects.length).padStart(2, "0")} PROJECT</span>
      </header>
      <section className="projects-grid" aria-label="پروژه‌ها">
        {projects.map((project) => (
          <article className="project-card" key={project.name}>
            <div className="project-topline"><span>{project.category}</span><i /></div>
            <div className="project-title-row">
              <div className="project-icon">CE</div>
              <span className="project-status"><i />{project.status}</span>
            </div>
            <h2>{project.name}</h2>
            <p className="project-description">{project.description}</p>
            <div className="project-links">
              {project.links.map((item) => <Link href={item.href} key={item.href}>{item.label}<span>↗</span></Link>)}
            </div>
            <Link href={project.href} className="project-open">باز کردن پروژه <span>←</span></Link>
          </article>
        ))}
        <div className="project-placeholder"><span>+</span><strong>پروژه بعدی</strong><small>بعداً می‌توانی ابزارهای دیگر را اینجا اضافه کنی.</small></div>
      </section>
      <style>{`
        .projects-page{min-height:100vh;background:#0d0e11;color:#f1f2f4;padding:58px 34px 80px;font-family:var(--font-vazirmatn),Tahoma,sans-serif;box-sizing:border-box}
        .projects-page *{box-sizing:border-box}.projects-header{max-width:1120px;margin:0 auto 34px;display:flex;justify-content:space-between;align-items:flex-end;gap:20px}
        .projects-eyebrow{font:600 10px ui-monospace,monospace;letter-spacing:1.6px;color:#818894;direction:ltr;display:block;margin-bottom:12px}
        .projects-header h1{font-size:30px;font-weight:750;margin:0 0 7px;letter-spacing:-.5px}.projects-header p{margin:0;color:#8f95a3;font-size:13px}
        .projects-count{font:11px ui-monospace,monospace;color:#7f8693;border:1px solid #2b2e37;border-radius:6px;padding:8px 10px;direction:ltr}
        .projects-grid{max-width:1120px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,320px),1fr));gap:15px;align-items:stretch}
        .project-card,.project-placeholder{border:1px solid #2b2e37;border-radius:10px;background:#15171d;padding:20px;min-width:0}
        .project-topline{display:flex;justify-content:space-between;align-items:center;color:#858b99;font:10px ui-monospace,monospace;letter-spacing:.8px;direction:ltr}
        .project-topline i{width:7px;height:7px;border-radius:50%;background:#79ba86;box-shadow:0 0 0 4px #79ba8618}
        .project-title-row{display:flex;justify-content:space-between;align-items:center;margin-top:24px}
        .project-icon{width:42px;height:42px;display:grid;place-items:center;border:1px solid #4b3b20;border-radius:9px;color:#f1bd4c;background:#211d14;font:700 13px ui-monospace,monospace}
        .project-status{display:flex;align-items:center;gap:6px;color:#a6cba8;font:10px ui-monospace,monospace;direction:ltr}.project-status i{width:5px;height:5px;border-radius:50%;background:#84bd8b}
        .project-card h2{font-size:19px;margin:18px 0 6px;font-weight:720;direction:ltr;text-align:left}.project-description{font-size:12px;color:#969ca8;line-height:2;margin:0;min-height:48px}
        .project-links{display:flex;gap:7px;flex-wrap:wrap;margin-top:20px;padding-top:16px;border-top:1px solid #292c34}
        .project-links a{border:1px solid #343741;border-radius:6px;padding:6px 9px;color:#c7cbd3;text-decoration:none;font-size:11px;transition:border-color .15s,background .15s}
        .project-links a:hover{background:#20232a;border-color:#565b68}.project-links span{margin-inline-start:6px;color:#8b919d}
        .project-open{display:flex;justify-content:space-between;align-items:center;margin-top:17px;padding-top:13px;border-top:1px solid #292c34;text-decoration:none;color:#f0bd4d;font-size:12px;font-weight:650}
        .project-placeholder{display:flex;flex-direction:column;justify-content:center;align-items:center;min-height:240px;border-style:dashed;background:#111318;color:#656c79;text-align:center}
        .project-placeholder>span{width:35px;height:35px;border:1px solid #343741;border-radius:50%;display:grid;place-items:center;font-size:20px;margin-bottom:13px}
        .project-placeholder strong{font-size:12px;font-weight:600}.project-placeholder small{font-size:10px;margin-top:5px}
        @media(max-width:600px){.projects-page{padding:34px 16px 54px}.projects-header h1{font-size:26px}.project-placeholder{min-height:170px}}
      `}</style>
    </main>
  );
}
