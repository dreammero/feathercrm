// Spike Worker. Routes:
//   GET /pdf?mode=standard|embedded  -> renders the sample (check CPU with `pnpm tail` when deployed)
//   GET /bs                          -> AD<->BS checks for nepali-date-converter inside workerd
//   POST /mail?to=addr               -> spike (b): sends the PDF via Brevo (needs BREVO_API_KEY, MAIL_FROM)
import NepaliDate from 'nepali-date-converter';
import { renderProforma, hotelNiwas, type FontMode } from './render.ts';
import regular from '../assets/fonts/arimo-400-normal.ttf';
import bold from '../assets/fonts/arimo-700-normal.ttf';
import italic from '../assets/fonts/arimo-400-italic.ttf';
import boldItalic from '../assets/fonts/arimo-700-italic.ttf';
import logoJpg from '../assets/logo.jpg';

interface Env {
  BREVO_API_KEY?: string;
  MAIL_FROM?: string;
}

const u8 = (b: ArrayBuffer) => new Uint8Array(b);

async function render(mode: FontMode) {
  return renderProforma(hotelNiwas, {
    fontMode: mode,
    fonts: { regular: u8(regular), bold: u8(bold), italic: u8(italic), boldItalic: u8(boldItalic) },
    logo: { bytes: u8(logoJpg), kind: 'jpg' },
    fixedDate: new Date('2025-10-14T00:00:00Z'),
  });
}

function base64(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (url.pathname === '/pdf') {
      const pdf = await render(url.searchParams.get('mode') === 'embedded' ? 'embedded' : 'standard');
      return new Response(pdf, { headers: { 'content-type': 'application/pdf' } });
    }
    if (url.pathname === '/bs') {
      const ad = (y: number, m: number, d: number) => new Date(Date.UTC(y, m - 1, d));
      return Response.json({
        '2025-10-14 AD': new NepaliDate(ad(2025, 10, 14)).getBS(),
        '2082-04-01 BS (FY 2082-83 start)': new NepaliDate(2082, 3, 1).getAD(),
        '2083-04-01 BS (FY 2083-84 start)': new NepaliDate(2083, 3, 1).getAD(),
        note: 'months are 0-indexed in this library',
      });
    }
    if (url.pathname === '/mail' && req.method === 'POST') {
      const to = url.searchParams.get('to');
      if (!env.BREVO_API_KEY || !env.MAIL_FROM || !to) return new Response('Set BREVO_API_KEY, MAIL_FROM and ?to=', { status: 400 });
      const pdf = await render('embedded');
      const res = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: { 'api-key': env.BREVO_API_KEY, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify({
          sender: { email: env.MAIL_FROM, name: 'Dream Mero' },
          to: [{ email: to }],
          subject: 'Proforma Invoice PI-2082-83-0001 (spike test)',
          htmlContent: '<p>Dear Hotel Niwas,</p><p>Please find attached proforma invoice PI-2082-83-0001.</p><p>This is a proforma invoice only. Tax invoice will be provided later once the transaction is successful.</p>',
          attachment: [{ name: 'PI-2082-83-0001.pdf', content: base64(pdf) }],
        }),
      });
      return new Response(`Brevo ${res.status}: ${await res.text()}`, { status: res.ok ? 200 : 502 });
    }
    return new Response('Spike routes: /pdf?mode=standard|embedded, /bs, POST /mail?to=', { status: 404 });
  },
} satisfies ExportedHandler<Env>;
