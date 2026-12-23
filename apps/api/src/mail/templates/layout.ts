/**
 * The one layout of every email: plain text plus simple HTML, with no pictures, styles or scripts
 * from elsewhere (R14). Templates pass plain text only; this file is the only one that writes HTML
 * and it escapes everything.
 */

export interface DormIdentity {
  name: string;
  phone: string | null;
  lineId: string | null;
  email: string | null;
}

export interface MailContent {
  subject: string;
  text: string;
  html: string;
}

export type MailBlock =
  | { kind: 'text'; text: string }
  | { kind: 'facts'; rows: readonly (readonly [label: string, value: string])[] }
  | { kind: 'code'; code: string }
  | { kind: 'link'; label: string; url: string };

export interface MailTemplate {
  /** The dorm's name is added after it. */
  subject: string;
  blocks: readonly MailBlock[];
  /** What to do if the email is unexpected. */
  notice: string;
}

/** For emails that change nothing until someone acts on them. */
export const NOTICE_IGNORE = 'ถ้าคุณไม่ได้ทำรายการนี้ ไม่ต้องทำอะไร และอย่าส่งรหัสหรือลิงก์นี้ให้ใคร';
/** For emails about something that exists already. */
export const NOTICE_CONTACT = 'ถ้าคุณไม่ได้ทำรายการนี้ กรุณาติดต่อหอพัก';

const FALLBACK_NAME = 'หอพัก';

const HTML_ENTITIES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ENTITIES[char] ?? char);
}

function contactLines(dorm: DormIdentity): string[] {
  return [
    dorm.phone && `โทร ${dorm.phone}`,
    dorm.lineId && `LINE ${dorm.lineId}`,
    dorm.email && `อีเมล ${dorm.email}`,
  ].filter((line): line is string => Boolean(line));
}

function blockText(block: MailBlock): string {
  switch (block.kind) {
    case 'text':
      return block.text;
    case 'facts':
      return block.rows.map(([label, value]) => `${label}: ${value}`).join('\n');
    case 'code':
      return block.code;
    case 'link':
      return `${block.label}:\n${block.url}`;
  }
}

const withBreaks = (text: string) => escapeHtml(text).replace(/\r\n|\r|\n/g, '<br>');

function blockHtml(block: MailBlock): string {
  switch (block.kind) {
    case 'text':
      return `<p style="margin:0 0 16px">${withBreaks(block.text)}</p>`;
    case 'facts': {
      const rows = block.rows.map(
        ([label, value]) =>
          `<tr><td style="padding:4px 16px 4px 0;color:#555;vertical-align:top">${escapeHtml(label)}</td>` +
          `<td style="padding:4px 0">${withBreaks(value)}</td></tr>`,
      );
      return `<table role="presentation" style="margin:0 0 16px;border-collapse:collapse">${rows.join('')}</table>`;
    }
    case 'code':
      return `<p style="margin:0 0 16px;font-size:32px;font-weight:bold;letter-spacing:6px">${escapeHtml(block.code)}</p>`;
    case 'link':
      return `<p style="margin:0 0 16px"><a href="${escapeHtml(block.url)}" style="display:inline-block;padding:12px 20px;background:#1f2937;color:#fff;text-decoration:none;border-radius:6px">${escapeHtml(block.label)}</a></p>`;
  }
}

export function renderMail(
  dorm: DormIdentity,
  { subject, blocks, notice }: MailTemplate,
): MailContent {
  const name = dorm.name.trim() || FALLBACK_NAME;
  const footer = [name, ...contactLines(dorm)];
  return {
    subject: `${subject} – ${name}`,
    text: `${[...blocks.map(blockText), notice, footer.join('\n')].join('\n\n')}\n`,
    html: [
      '<!doctype html><html lang="th"><head><meta charset="utf-8">',
      `<title>${escapeHtml(subject)}</title></head>`,
      '<body style="margin:0;padding:24px;font-family:sans-serif;font-size:16px;line-height:1.6;color:#111">',
      '<div style="max-width:560px;margin:0 auto">',
      `<p style="margin:0 0 24px;font-size:20px;font-weight:bold">${escapeHtml(name)}</p>`,
      ...blocks.map(blockHtml),
      `<p style="margin:24px 0 0;color:#555;font-size:14px">${escapeHtml(notice)}</p>`,
      `<p style="margin:16px 0 0;color:#555;font-size:14px">${footer.map(escapeHtml).join('<br>')}</p>`,
      '</div></body></html>',
    ].join('\n'),
  };
}
