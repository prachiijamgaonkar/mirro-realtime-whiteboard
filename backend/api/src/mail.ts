import nodemailer from 'nodemailer';

/**
 * Outgoing email. Configured by SMTP_URL (e.g. smtps://user%40gmail.com:app-password@smtp.gmail.com).
 * Without it the server runs normally and the email features report themselves as unavailable.
 */
const url = process.env.SMTP_URL;
export const mailEnabled = !!url;
const transport = url ? nodemailer.createTransport(url) : null;

// Links are built from configuration, never from request headers, which an attacker could forge.
export const publicUrl = (process.env.PUBLIC_URL || 'http://localhost:8080').replace(/\/+$/, '');
const from = process.env.MAIL_FROM || (url ? `Mirro <${decodeURIComponent(new URL(url).username) || 'no-reply@mirro.local'}>` : '');

/** Fire and forget: the request must not wait on (or reveal anything through) the mail server. */
export function sendMail(to: string, subject: string, text: string) {
  transport?.sendMail({ from, to, subject, text }).catch((e) => console.error('mail failed:', e.message));
}
