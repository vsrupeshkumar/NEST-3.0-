/**
 * Two clashing statements side by side, the differing words lit up. Quotes
 * are untrusted source text: rendered as text, never as markup.
 */
import { contrast, daysBetween } from '../live/contrast';
import { Icon } from './Icon';

export interface LensSide {
  text: string;
  who?: string | null;
  at?: string | null;
  source?: string | null;
}

export function ContrastLens({
  left,
  right,
  verdict,
}: {
  left: LensSide;
  right: LensSide;
  verdict?: string;
}) {
  const c = contrast(left.text, right.text);
  const gap = left.at && right.at ? daysBetween(left.at, right.at) : null;
  return (
    <div className="contrast-lens" role="group" aria-label="Contrast lens">
      <Side side={left} tokens={c.left} tone="then" />
      <div className="contrast-mid" aria-hidden="true">
        <span className="contrast-bolt">
          <Icon name="contrast" size={18} />
        </span>
        {gap !== null && <span className="contrast-gap">{gap} d</span>}
      </div>
      <Side side={right} tokens={c.right} tone="now" />
      <p className="contrast-foot muted">
        {verdict && <strong>{verdict}</strong>}
        {verdict && ' · '}
        {Math.round(c.overlap * 100)}% same words
        {gap !== null ? ` · ${gap} days apart` : ''}
      </p>
    </div>
  );
}

function Side({
  side,
  tokens,
  tone,
}: {
  side: LensSide;
  tokens: ReturnType<typeof contrast>['left'];
  tone: 'then' | 'now';
}) {
  return (
    <figure className={`contrast-side ${tone}`}>
      <figcaption>
        <b>{side.who ?? 'unknown'}</b>
        {side.at && <span className="muted"> · {side.at.slice(0, 10)}</span>}
        {side.source && <span className="source-chip mono">{side.source}</span>}
      </figcaption>
      <blockquote>
        {tokens.map((t, i) => (
          <span key={i}>
            {t.differs ? <mark className="contrast-mark">{t.text}</mark> : t.text}
            {i < tokens.length - 1 ? ' ' : ''}
          </span>
        ))}
      </blockquote>
    </figure>
  );
}
