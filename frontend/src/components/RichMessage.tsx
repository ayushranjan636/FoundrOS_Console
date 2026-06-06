import { Fragment } from "react";

const URL_RE = /https?:\/\/[^\s<>"')\]]+/g;

function linkLabel(url: string): string {
  if (/docs\.google\.com\/spreadsheets/i.test(url)) return "Open Google Sheet";
  if (/docs\.google\.com\/document/i.test(url)) return "Open Google Doc";
  if (/docs\.google\.com/i.test(url)) return "Open in Google";
  if (/drive\.google\.com/i.test(url)) return "Open in Drive";
  return "Open link";
}

function renderInline(text: string, keyPrefix: string) {
  const mentionParts = text.split(/(@[\w.-]+)/g);
  return mentionParts.map((part, i) => {
    if (part.startsWith("@")) {
      return (
        <span key={`${keyPrefix}-m${i}`} className="mention">
          {part}
        </span>
      );
    }
    const boldParts = part.split(/(\*\*[^*]+\*\*)/g);
    return boldParts.map((seg, j) => {
      if (seg.startsWith("**") && seg.endsWith("**")) {
        return <strong key={`${keyPrefix}-b${i}-${j}`}>{seg.slice(2, -2)}</strong>;
      }
      return <Fragment key={`${keyPrefix}-t${i}-${j}`}>{seg}</Fragment>;
    });
  });
}

function renderLineWithLinks(text: string, keyPrefix: string) {
  const nodes: React.ReactNode[] = [];
  let last = 0;
  let idx = 0;
  const re = new RegExp(URL_RE.source, "g");
  let match: RegExpExecArray | null;

  while ((match = re.exec(text)) !== null) {
    if (match.index > last) {
      nodes.push(
        <span key={`${keyPrefix}-p${idx++}`}>{renderInline(text.slice(last, match.index), `${keyPrefix}-p${idx}`)}</span>
      );
    }
    const url = match[0].replace(/[.,;:!?)]+$/, "");
    nodes.push(
      <a
        key={`${keyPrefix}-l${idx++}`}
        className="msg-link-btn"
        href={url}
        target="_blank"
        rel="noreferrer"
      >
        {linkLabel(url)}
      </a>
    );
    last = match.index + match[0].length;
  }

  if (last < text.length) {
    nodes.push(<span key={`${keyPrefix}-p${idx}`}>{renderInline(text.slice(last), `${keyPrefix}-p${idx}`)}</span>);
  }

  return nodes.length ? nodes : renderInline(text, keyPrefix);
}

function renderBlock(line: string, key: string, compact?: boolean) {
  const trimmed = line.trim();
  if (!trimmed) return null;

  if (/^#{1,3}\s+/.test(trimmed)) {
    const level = trimmed.match(/^#+/)?.[0].length || 1;
    const content = trimmed.replace(/^#+\s+/, "");
    if (level >= 3 || compact) {
      return (
        <p key={key} className="rm-subhead">
          {renderLineWithLinks(content, key)}
        </p>
      );
    }
    if (level === 2) {
      return (
        <h4 key={key} className="rm-h4">
          {renderLineWithLinks(content, key)}
        </h4>
      );
    }
    return (
      <h3 key={key} className="rm-h3">
        {renderLineWithLinks(content, key)}
      </h3>
    );
  }

  if (/^[-*•]\s+/.test(trimmed)) {
    return (
      <p key={key} className="rm-bullet">
        <span className="rm-bullet-dot" aria-hidden="true">•</span>
        {renderLineWithLinks(trimmed.replace(/^[-*•]\s+/, ""), key)}
      </p>
    );
  }

  return (
    <p key={key} className="rm-line">
      {renderLineWithLinks(trimmed, key)}
    </p>
  );
}

export default function RichMessage({ text, compact = false }: { text: string; compact?: boolean }) {
  const hasBlocks = /[\n]|^#{1,3}\s/m.test(text);

  if (hasBlocks) {
    const lines = text.split("\n");
    return (
      <div className={`rich-msg ${compact ? "rich-msg-compact" : ""}`}>
        {lines.map((line, i) => renderBlock(line, `ln${i}`, compact)).filter(Boolean)}
      </div>
    );
  }

  return <div className={`rich-msg ${compact ? "rich-msg-compact" : ""}`}>{renderLineWithLinks(text, "single")}</div>;
}
