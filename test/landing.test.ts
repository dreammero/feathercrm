// The public site's facts: the price in rupees, backups, project files, and the maker credited as Mero Dream.
import { describe, expect, it } from 'vitest';
import { sessionApp } from './fixtures.ts';

const page = async (path: string) => (await sessionApp().request(path)).text();

describe('public site', () => {
  it('prices in rupees, tells about encrypted nightly backups and project folders, and never names the drive', async () => {
    const html = await page('/');
    expect(html).toContain('Starting from just NRs. 500 per month');
    expect(html).not.toContain('$5');
    expect(html).toMatch(/backed up every night/i);
    expect(html).toMatch(/encrypted/i);
    expect(html).toMatch(/each project.{0,40}folder/i);
    expect(html).not.toMatch(/google|drive/i);
  });

  it('credits Mero Dream with a link to merodream.com, on the landing page and the legal pages', async () => {
    for (const path of ['/', '/privacy', '/terms']) {
      const html = await page(path);
      expect(html).toContain('href="https://merodream.com"');
      expect(html).toContain('Mero Dream');
      expect(html).not.toContain('Dream Mero');
    }
    expect(await page('/')).toContain('Made beautifully by');
    expect(await page('/terms')).toContain('NRs. 500 per month');
  });
});
