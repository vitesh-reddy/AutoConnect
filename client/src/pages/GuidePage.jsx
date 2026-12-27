import { GUIDE_SECTIONS } from '../components/guide/sections.jsx';
import WorkPage from '../components/layout/WorkPage.jsx';

export default function GuidePage() {
  return (
    <WorkPage>
      <div className="head">
        <h1>Guide</h1>
        <p className="sub">How to find people, invite them and see who accepted.</p>
      </div>
      <div className="guide">
        <nav aria-label="On this page">
          {GUIDE_SECTIONS.map(({ id, title }) => (
            <a key={id} href={`#${id}`}>
              {title}
            </a>
          ))}
        </nav>
        <div>
          {GUIDE_SECTIONS.map(({ id, title, body }) => (
            <section key={id} id={id} aria-labelledby={`${id}-title`}>
              <h2 id={`${id}-title`}>{title}</h2>
              <div>{body}</div>
            </section>
          ))}
        </div>
      </div>
    </WorkPage>
  );
}
