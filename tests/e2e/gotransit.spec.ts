import { expect, test, type Page } from '@playwright/test';

// Deep link A->B stop-to-stop supaya tidak bergantung pada welcome flow.
const ROUTE_URL =
  '/peta?fromLanding=1' +
  '&origLabel=Blok%20M%20BCA%20(MRT)&origLat=-6.24446&origLon=106.79813&origStopId=mrt_rail_node_6196107726' +
  '&destLabel=Monumen%20Nasional%20(TJ%20BRT)&destLat=-6.17625&destLon=106.82286&destStopId=tj_brt_H00131P';

function collectErrors(page: Page) {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}`));
  page.on('console', (m) => {
    if (m.type() !== 'error') return;
    const t = m.text();
    // Abaikan noise tile/font pihak ketiga.
    if (/tile|font|sprite|ERR_BLOCKED|favicon/i.test(t)) return;
    errors.push(`console: ${t}`);
  });
  return errors;
}

test.describe('API', () => {
  test('meta & healthz sehat', async ({ request }) => {
    const meta = await request.get('/api/meta');
    expect(meta.ok()).toBeTruthy();
    const j = await meta.json();
    expect(j.stops_count).toBeGreaterThan(7000);
  });

  test('geocode lokal menemukan alamat non-halte', async ({ request }) => {
    const r = await request.get('/api/geocode?q=bintaro&mode=local');
    expect(r.ok()).toBeTruthy();
    const { results } = await r.json();
    expect(results.length).toBeGreaterThan(0);
  });

  test('lokasi di luar jangkauan (Karawang) ditolak', async ({ request }) => {
    const r = await request.post('/api/route', {
      data: {
        origin: { label: 'Karawang', lat: -6.3227, lon: 107.3376 },
        dest: { label: 'Monas', lat: -6.1754, lon: 106.8272 },
        depart_time: '10:00',
        day_type: 'weekday',
      },
    });
    expect(r.status()).toBe(400);
    expect((await r.json()).error).toContain('luar jangkauan');
  });

  test('route Blok M -> Monas urut termurah dulu', async ({ request }) => {
    const r = await request.post('/api/route', {
      data: {
        origin: { label: 'Blok M', lat: -6.2442, lon: 106.8012 },
        dest: { label: 'Monas', lat: -6.1754, lon: 106.8272 },
        depart_time: '10:00',
        day_type: 'weekday',
        period: 'auto',
        use_integration: true,
        prefer_ojol_short_walk: false,
        max_routes: 3,
      },
    });
    expect(r.ok()).toBeTruthy();
    const { routes } = await r.json();
    expect(routes.length).toBeGreaterThan(0);
    for (let i = 1; i < routes.length; i++) {
      expect(routes[i - 1].fare.total_low).toBeLessThanOrEqual(routes[i].fare.total_low);
    }
  });
});

test.describe('Landing page & kalkulator', () => {
  test('tampil tanpa error dan kalkulator menghitung 3 kartu', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto('/');
    await expect(page.getByText('Kalkulator Tarif Halte ke Halte')).toBeVisible();
    await expect(page.getByText('Kartu Reguler')).toBeVisible();
    await expect(page.getByText('Kartu Hak Integrasi')).toBeVisible();
    await expect(page.getByText('Kartu JakLingko')).toBeVisible();
    await page.getByRole('button', { name: /Simulasi transit TJ/ }).click();
    await page.getByRole('button', { name: 'Lihat rincian' }).click();
    await expect(page.getByText('Rincian tarif & catatan')).toBeVisible();
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('tautan "Lihat di Peta" membuka /peta', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('link', { name: /Lihat di Peta/ }).first().click();
    await expect(page).toHaveURL(/\/peta/);
  });
});

test.describe('Peta & rute', () => {
  test('peta render canvas tanpa page error', async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto(ROUTE_URL);
    await expect(page.locator('canvas.maplibregl-canvas')).toBeVisible({ timeout: 30_000 });
    expect(errors, errors.join('\n')).toEqual([]);
  });

  test('buka overlay detail rute, ganti opsi, tutup dengan Esc', async ({ page }) => {
    await page.goto(ROUTE_URL);
    const firstCard = page.getByText('Lihat visualisasi rute').first();
    await expect(firstCard).toBeVisible({ timeout: 30_000 });
    await firstCard.click();

    const sheet = page.getByRole('region', { name: 'Visualisasi detail rute perjalanan' });
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Diagram Jalur & Stasiun')).toBeVisible();
    await expect(sheet.getByText(/hanyalah\s+estimasi/)).toBeVisible();
    // Harga coret sudah dihapus.
    await expect(sheet.locator('s')).toHaveCount(0);

    const opt2 = sheet.getByRole('button', { name: 'Opsi 2' });
    if (await opt2.count()) {
      await opt2.click();
      await expect(sheet.getByText('Diagram Jalur & Stasiun')).toBeVisible();
    }

    await page.keyboard.press('Escape');
    await expect(sheet).toBeHidden();
  });
});
