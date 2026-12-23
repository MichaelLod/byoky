/** What the setup guides share: numbered steps, code blocks and their styles. */

export function Step({
  n,
  title,
  subtitle,
  highlight,
  children,
}: {
  n: number;
  title: string;
  subtitle: string;
  highlight?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section id={`step-${n}`} className={`oc-step ${highlight ? 'oc-step-highlight' : ''}`}>
      <div className="oc-step-head">
        <span className="oc-step-num">{n}</span>
        <div>
          <h2>{title}</h2>
          <p className="oc-step-sub">{subtitle}</p>
        </div>
      </div>
      <div className="oc-step-body">{children}</div>
    </section>
  );
}

export function Code({ children }: { children: string }) {
  return (
    <pre className="oc-code">
      <code>{children}</code>
    </pre>
  );
}

export const guideStyles = `
.oc-page {
  color: var(--bone);
}

.oc-container {
  max-width: 820px;
  padding-top: 132px;
  padding-bottom: 96px;
}

/* Hero */
.oc-hero { margin-bottom: 56px; text-align: center; }
.oc-eyebrow {
  display: inline-block;
  font-family: var(--font-code);
  font-size: 12px;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: var(--fog);
  background: var(--crypt);
  border: 1px solid var(--seam);
  padding: 6px 12px;
  margin-bottom: 22px;
}
.oc-hero h1 {
  font-size: 48px;
  line-height: 1.02;
  margin: 0 0 18px;
}
.oc-lede {
  font-size: 17px;
  line-height: 1.65;
  color: var(--fog);
  max-width: 680px;
  margin: 0 0 28px;
}
.oc-cta-row { display: flex; gap: 12px; flex-wrap: wrap; }

/* Version hint */
.oc-version-hint {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  margin: -32px auto 40px;
  max-width: 680px;
  padding: 12px 16px;
  background: rgba(251, 191, 36, 0.08);
  border: 1px solid rgba(251, 191, 36, 0.3);
  font-size: 13.5px;
  line-height: 1.55;
  color: var(--fog);
}
.oc-version-hint svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--amber);
}
.oc-version-hint strong { color: var(--bone); }
.oc-version-hint code {
  font-family: var(--font-mono), monospace;
  font-size: 12.5px;
  background: rgba(251, 191, 36, 0.14);
  padding: 1px 5px;
}

/* Two credential paths */
.oc-paths { margin-bottom: 64px; }
.oc-paths-heading {
  font-family: var(--font-code);
  font-size: 12px;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: 0.14em;
  color: var(--dim);
  margin-bottom: 12px;
  padding-left: 2px;
}
.oc-paths-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 14px;
}
.oc-path-card {
  padding: 22px 22px 18px;
  background: var(--crypt);
  border: 1px solid var(--seam-strong);
  display: flex;
  flex-direction: column;
}
.oc-path-card h3 {
  font-size: 16px;
  margin: 0 0 8px;
  color: var(--bone);
}
.oc-path-card p {
  font-size: 14px;
  line-height: 1.6;
  color: var(--fog);
  margin: 0 0 10px;
}
.oc-path-card strong { color: var(--bone); }
.oc-path-card code {
  font-family: var(--font-mono), monospace;
  font-size: 12px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}
.oc-path-icon {
  width: 34px;
  height: 34px;
  display: flex;
  align-items: center;
  justify-content: center;
  border: 1px solid var(--seam-strong);
  color: var(--phosphor);
  margin-bottom: 14px;
}
.oc-path-tag {
  margin-top: auto !important;
  padding-top: 6px;
  font-size: 12px !important;
  color: var(--dim) !important;
}

/* Sub-card (alternative inside a step) */
.oc-option-card {
  padding: 12px 16px;
  background: var(--crypt);
  border: 1px solid var(--seam);
  font-size: 14px;
  line-height: 1.5;
  color: var(--fog);
}
.oc-option-card strong { color: var(--bone); }
.oc-option-card code {
  background: var(--ash);
  padding: 2px 6px;
  font-size: 13px;
}

/* Steps */
.oc-step {
  margin-bottom: 12px;
  padding: 28px 28px 24px;
  border: 1px solid var(--seam);
  background: var(--crypt);
  scroll-margin-top: 100px;
}
.oc-step-head {
  display: flex;
  gap: 16px;
  align-items: flex-start;
  margin-bottom: 18px;
}
.oc-step-num {
  flex-shrink: 0;
  width: 38px;
  height: 38px;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--void);
  border: 1px solid var(--seam-strong);
  color: var(--phosphor);
  font-weight: 500;
  font-size: 15px;
  font-family: var(--font-mono), monospace;
}
.oc-step-head h2 {
  font-size: 21px;
  margin: 0 0 6px;
  line-height: 1.25;
  color: var(--bone);
}
.oc-step-sub {
  margin: 0;
  font-size: 14px;
  color: var(--fog);
  line-height: 1.55;
}
.oc-step-body { font-size: 15px; line-height: 1.65; color: var(--fog); }
.oc-step-body p { margin: 12px 0; }
.oc-step-body strong { color: var(--bone); }
.oc-step-body code {
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}

/* Install card grid (step 1) */
.oc-install-grid {
  display: flex;
  gap: 10px;
  margin: 14px 0 6px;
  flex-wrap: wrap;
}
.oc-install-card {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 8px 14px;
  border: 1px solid var(--seam);
  background: var(--ash);
  text-decoration: none;
  color: var(--bone);
  transition: border-color 0.15s;
}
.oc-install-card:hover {
  border-color: var(--violet);
}
.oc-install-card span {
  font-family: var(--font-code);
  font-weight: 500;
  font-size: 12px;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

/* Lists */
.oc-list { margin: 12px 0; padding-left: 22px; }
.oc-list li { margin-bottom: 8px; line-height: 1.6; }
.oc-link {
  color: var(--phosphor);
  text-decoration: underline;
  text-decoration-color: var(--seam-strong);
  text-underline-offset: 3px;
}
.oc-link:hover { text-decoration-color: var(--violet); }
.oc-note {
  font-size: 14px;
  color: var(--fog);
  margin: 14px 0 0;
  line-height: 1.6;
}
.oc-note-muted { color: var(--dim); font-size: 13px; }

/* Code blocks */
.oc-code {
  background: var(--ink) !important;
  border: 1px solid var(--seam) !important;
  padding: 16px 18px;
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  line-height: 1.7;
  color: var(--bone) !important;
  overflow-x: auto;
  margin: 14px 0;
}
.oc-code code { background: none !important; padding: 0; color: inherit !important; font-size: inherit; }

/* Generic section */
.oc-section { margin-top: 16px; margin-bottom: 8px; }
.oc-section h2 {
  font-size: 24px;
  margin: 0 0 12px;
  color: var(--bone);
}
.oc-section p {
  font-size: 15px;
  line-height: 1.65;
  color: var(--fog);
  margin: 12px 0;
}
.oc-section code {
  font-family: var(--font-mono), monospace;
  font-size: 13px;
  background: var(--ash);
  padding: 2px 6px;
  color: var(--phosphor);
}
.oc-section .oc-list { color: var(--fog); }

/* Closing */
.oc-closing {
  margin-top: 12px;
  padding: 36px 32px;
  border: 1px solid var(--seam);
  background: var(--crypt);
  text-align: center;
}
.oc-closing h2 {
  font-size: 26px;
  margin: 0 0 10px;
  color: var(--bone);
}
.oc-closing p {
  color: var(--fog);
  font-size: 15px;
  margin: 0 auto 22px;
  max-width: 460px;
  line-height: 1.6;
}
.oc-closing .oc-cta-row { justify-content: center; }

/* Responsive */
@media (max-width: 720px) {
  .oc-container { padding-top: 100px; padding-bottom: 64px; }
  .oc-hero h1 { font-size: 34px; }
  .oc-lede { font-size: 16px; }
  .oc-install-grid { flex-direction: column; }
  .oc-paths-grid { grid-template-columns: 1fr; }
  .oc-step { padding: 22px 20px; }
  .oc-step-head h2 { font-size: 19px; }
  .oc-closing { padding: 28px 22px; }
}
/* The site's sections are a screen apart; a guide's belong together. */
.oc-page .oc-section { padding: 0; margin: 56px 0 0; }
.oc-page .oc-section:last-of-type { margin-bottom: 72px; }
.oc-page .oc-lede { margin-left: auto; margin-right: auto; }
.oc-table { width: 100%; border-collapse: collapse; margin: 4px 0 16px; font-size: 14px; }
.oc-table th, .oc-table td { text-align: left; padding: 9px 12px 9px 0; border-bottom: 1px solid var(--seam); vertical-align: top; }
.oc-table th { color: var(--dim); font-weight: 600; font-size: 12px; }
`;
