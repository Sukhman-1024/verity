import { test, expect } from '@playwright/test';

const API_BASE = 'http://127.0.0.1:8000';

const MOCK_VIDEO_AUDIT_RESULT = {
  id: 'e2e-mock-video-01',
  sourceType: 'youtube',
  source_type: 'youtube',
  sourcePlatformLabel: 'YouTube Video',
  source_url: 'https://www.youtube.com/watch?v=e2eMockVid01',
  canonical_url: 'https://www.youtube.com/watch?v=e2eMockVid01',
  creatorHandle: '@e2e_mock_creator',
  videoTitle: 'Mock E2E Tech Review — Sponsor & Claim Check',
  durationLabel: '03:20',
  is_video: true,
  promoShare: {
    percentage: 15,
    totalDuration: '03:20',
    promoRange: '01:00 – 01:30',
    sponsorWindows: [
      { start: '01:00', end: '01:30', label: 'Mid-roll VPN mention', type: 'sponsor' },
    ],
  },
  disclosure: {
    status: 'Partially Disclosed',
    variant: 'warning',
    details: 'Verbal mention only; no pinned disclosure in description.',
    explanation: 'Verbal mention only; no pinned disclosure in description.',
  },
  authenticity: {
    verdictLabel: 'Mostly Verified',
    variant: 'success',
    summaryText: '1 of 1 verifiable claim matched independent testing.',
    counts: { verified: 1, exaggerated: 0, misleading: 0 },
  },
  finalVerdict: {
    score: 78,
    worthTrusting: 'Mostly Reliable',
    trustVariant: 'success',
    takeaway: 'Solid benchmark overview with one brief sponsored segment.',
  },
  claims: [
    {
      timestamp: '00:42',
      quote: 'Battery lasted 14 hours in our continuous loop test.',
      verdict: 'Verified',
      explanation: 'Consistent with independent lab tests reporting 13.5–14.5 hours.',
      sourceNote: 'Cross-checked against published hardware reviews.',
    },
  ],
  redFlags: [
    {
      title: 'Brief mid-roll sponsor',
      severity: 'low',
      detail: '30-second sponsor read starts at 01:00.',
    },
  ],
  transcript: [
    { timestamp: '00:00', text: 'Let us look at real-world battery numbers.', isPromo: false },
    { timestamp: '01:00', text: 'Thanks to NordDemo for sponsoring this video.', isPromo: true },
  ],
};

const MOCK_IMAGE_POST_RESULT = {
  id: 'e2e-mock-yt-post-01',
  sourceType: 'youtube',
  source_type: 'youtube',
  sourcePlatformLabel: 'YouTube Community Post',
  source_url: 'https://www.youtube.com/post/UgkxE2EMockPost01',
  canonical_url: 'https://www.youtube.com/post/UgkxE2EMockPost01',
  creatorHandle: '@e2e_post_creator',
  videoTitle: 'Community Poll Graphic — Image Only Post',
  durationLabel: 'Image Post',
  is_video: false,
  is_image_post: true,
  promoShare: {
    percentage: 0,
    totalDuration: 'Image Post',
    promoRange: 'No promo detected',
    sponsorWindows: [],
  },
  disclosure: {
    status: 'Organic',
    variant: 'success',
    details: 'No commercial sponsorship detected in image or caption.',
    explanation: 'No commercial sponsorship detected in image or caption.',
  },
  authenticity: {
    verdictLabel: 'Clean Visual Post',
    variant: 'success',
    summaryText: 'No misleading claims or undisclosed promotions detected.',
    counts: { verified: 0, exaggerated: 0, misleading: 0 },
  },
  finalVerdict: {
    score: 86,
    worthTrusting: 'Trustworthy',
    trustVariant: 'success',
    takeaway: 'Clean informational infographic with no undisclosed ad.',
  },
  claims: [],
  redFlags: [],
  transcript: [],
};

test.describe('Verity Core Journeys (Deterministic Mocks)', () => {
  test('Audit completes past 92% (40 -> 85 -> 92 -> 100) without white screen', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const steps = [
      { status: 'processing', progress: 40, step_label: 'Extracting transcript...' },
      { status: 'processing', progress: 85, step_label: 'Cross-checking claims...' },
      { status: 'processing', progress: 92, step_label: 'Finalizing forensic verdict...' },
      {
        status: 'completed',
        progress: 100,
        step_label: 'Audit complete',
        result: MOCK_VIDEO_AUDIT_RESULT,
      },
    ];
    let pollIdx = 0;

    await page.route(`${API_BASE}/api/analyze`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-job-92' }),
      });
    });

    await page.route(`${API_BASE}/api/status/e2e-job-92`, async (route) => {
      const payload = steps[Math.min(pollIdx, steps.length - 1)];
      pollIdx += 1;
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });
    });

    await page.goto('/');
    await page.waitForSelector('#analyze-workspace input[name="audit_url"]');
    await page.fill(
      '#analyze-workspace input[name="audit_url"]',
      'https://www.youtube.com/watch?v=e2eMockVid01'
    );
    await page.click('#analyze-workspace button[type="submit"]');

    await expect(page.getByText('Mock E2E Tech Review — Sponsor & Claim Check')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText('Mostly Reliable')).toBeVisible();
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Image-only YouTube Community Post renders cleanly with empty transcript', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.route(`${API_BASE}/api/analyze`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-job-img' }),
      });
    });

    await page.route(`${API_BASE}/api/status/e2e-job-img`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: MOCK_IMAGE_POST_RESULT,
        }),
      });
    });

    await page.goto('/');
    await page.waitForSelector('#analyze-workspace input[name="audit_url"]');
    await page.fill(
      '#analyze-workspace input[name="audit_url"]',
      'https://www.youtube.com/post/UgkxE2EMockPost01'
    );
    await page.click('#analyze-workspace button[type="submit"]');

    await expect(page.getByText('Community Poll Graphic — Image Only Post')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText('Trustworthy')).toBeVisible();
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Follow-Up Assistant enforces 3 free questions then shows Verity Pro gate', async ({ page }) => {
    await page.route(`${API_BASE}/api/analyze`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-job-chat' }),
      });
    });

    await page.route(`${API_BASE}/api/status/e2e-job-chat`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: MOCK_VIDEO_AUDIT_RESULT,
        }),
      });
    });

    let chatCall = 0;
    await page.route(`${API_BASE}/api/chat`, async (route) => {
      chatCall += 1;
      if (chatCall <= 3) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ answer: `Mock grounded answer #${chatCall}.` }),
        });
      } else {
        await route.fulfill({
          status: 402,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'FREE_LIMIT_REACHED' }),
        });
      }
    });

    await page.goto('/');
    await page.fill(
      '#analyze-workspace input[name="audit_url"]',
      'https://www.youtube.com/watch?v=e2eMockVid01'
    );
    await page.click('#analyze-workspace button[type="submit"]');

    const askFollowUpBtn = page.getByRole('button', { name: /Ask Follow-Up/i });
    await expect(askFollowUpBtn).toBeVisible({ timeout: 10000 });
    await askFollowUpBtn.click();

    const chatInput = page.locator('input[name="followup_question"]');
    await expect(chatInput).toBeVisible({ timeout: 10000 });

    for (let i = 1; i <= 3; i += 1) {
      await chatInput.fill(`Question ${i}?`);
      await page.click('button[aria-label="Send follow-up question"]');
      await expect(page.getByText(`Mock grounded answer #${i}.`)).toBeVisible();
    }

    await expect(page.getByText(/FREE LIMIT REACHED/i)).toBeVisible();
    await expect(page.getByRole('button', { name: /Unlock Pro/i })).toBeVisible();
  });

  test('Non-destructive backend auth/IDOR check rejects unauthenticated history access', async ({
    request,
  }) => {
    const listRes = await request.get(`${API_BASE}/api/history`);
    expect([401, 403]).toContain(listRes.status());

    const itemRes = await request.get(`${API_BASE}/api/history/nonexistent-id-check`);
    expect([401, 403]).toContain(itemRes.status());
  });

  test('Batch Audit auto-detects multi-link paste, isolates failure, and expands full dossier', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const urls = [
      'https://www.youtube.com/watch?v=e2eMockVid01',
      'https://www.youtube.com/post/UgkxE2EMockPost01',
      'https://example.com/unsupported-page',
    ];

    const initialPayload = {
      batch_id: 'e2e-batch-01',
      status: 'processing',
      total: 3,
      completed_count: 0,
      failed_count: 1,
      overall_progress: 40,
      items: [
        {
          index: 0,
          url: urls[0],
          platform: 'youtube',
          status: 'processing',
          progress: 45,
          step_label: 'Extracting transcript...',
          result: null,
          error: null,
        },
        {
          index: 1,
          url: urls[1],
          platform: 'youtube',
          status: 'queued',
          progress: 0,
          step_label: 'Queued',
          result: null,
          error: null,
        },
        {
          index: 2,
          url: urls[2],
          platform: 'unknown',
          status: 'failed',
          progress: 100,
          step_label: 'Validation failed',
          result: null,
          error: 'Unsupported platform URL.',
        },
      ],
    };

    const finalPayload = {
      batch_id: 'e2e-batch-01',
      status: 'partial_failure',
      total: 3,
      completed_count: 2,
      failed_count: 1,
      overall_progress: 100,
      items: [
        {
          index: 0,
          url: urls[0],
          platform: 'youtube',
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: MOCK_VIDEO_AUDIT_RESULT,
          error: null,
        },
        {
          index: 1,
          url: urls[1],
          platform: 'youtube',
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: MOCK_IMAGE_POST_RESULT,
          error: null,
        },
        {
          index: 2,
          url: urls[2],
          platform: 'unknown',
          status: 'failed',
          progress: 100,
          step_label: 'Validation failed',
          result: null,
          error: 'Unsupported platform URL.',
        },
      ],
    };

    await page.route(`${API_BASE}/api/audit/batch`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(initialPayload),
      });
    });

    await page.route(`${API_BASE}/api/audit/batch/e2e-batch-01`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(finalPayload),
      });
    });

    await page.goto('/');
    const urlInput = page.locator('#analyze-workspace input[name="audit_url"]');
    await expect(urlInput).toBeVisible();

    // Simulate multi-link paste in Paste URL mode -> auto-switches to Batch mode
    await urlInput.evaluate((el, text) => {
      const dt = new DataTransfer();
      dt.setData('text/plain', text);
      el.dispatchEvent(
        new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })
      );
    }, urls.join('\n'));

    await expect(page.locator('#analyze-workspace textarea[name="batch_urls"]')).toBeVisible();
    const submitBtn = page.getByRole('button', { name: /Analyze All \(3\)/i });
    await expect(submitBtn).toBeEnabled();
    await submitBtn.click();

    await expect(page.getByText('Batch Forensic Brief')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Mock E2E Tech Review — Sponsor & Claim Check')).toBeVisible({
      timeout: 10000,
    });
    await expect(page.getByText('Community Poll Graphic — Image Only Post')).toBeVisible();
    await expect(page.getByText('Unsupported platform URL.')).toBeVisible();

    // Expand the first item's full dossier and verify Follow-Up trigger is present
    await page.getByRole('button', { name: /Inspect Full Dossier/i }).first().click();
    await expect(page.getByRole('button', { name: /Ask Follow-Up/i }).first()).toBeVisible({
      timeout: 10000,
    });

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Campaign Workspace saves Batch results, displays aggregates, and reopens audit dossier', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // Seed mock authenticated session (zero real backend writes)
    await page.addInitScript(() => {
      window.localStorage.setItem('verity_access_token', 'mock-e2e-jwt-token');
      window.localStorage.setItem(
        'verity_user',
        JSON.stringify({
          id: 999,
          name: 'E2E Campaign Tester',
          email: 'e2e@verity.local',
          plan: 'free',
          is_verified: true,
        })
      );
    });

    let campaignsStore = [];
    let campaignItemsStore = {};

    await page.route(`${API_BASE}/api/auth/me`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 999,
            name: 'E2E Campaign Tester',
            email: 'e2e@verity.local',
            plan: 'free',
            is_verified: true,
          },
        }),
      });
    });

    await page.route(`${API_BASE}/api/history**`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ history: [] }),
      });
    });

    await page.route(`${API_BASE}/api/campaigns`, async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ campaigns: campaignsStore }),
        });
        return;
      }
      if (route.request().method() === 'POST') {
        const body = route.request().postDataJSON();
        const created = {
          id: 'cmp_e2e_001',
          user_id: 999,
          name: body.name,
          client_brand: body.client_brand || '',
          notes: body.notes || '',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
          item_count: 0,
          avg_reliability: null,
          avg_promo_share: null,
          flagged_count: 0,
        };
        campaignsStore = [created];
        campaignItemsStore[created.id] = [];
        await route.fulfill({
          status: 201,
          contentType: 'application/json',
          body: JSON.stringify(created),
        });
      }
    });

    await page.route(`${API_BASE}/api/campaigns/cmp_e2e_001/items`, async (route) => {
      const body = route.request().postDataJSON();
      const added = (body.items || []).map((entry, idx) => {
        const audit = entry.audit || entry;
        return {
          id: `cit_e2e_${idx}`,
          campaign_id: 'cmp_e2e_001',
          source_url: entry.source_url || audit.source_url || '',
          platform: audit.sourceType || 'youtube',
          creator: audit.creatorHandle || '@creator',
          title: audit.videoTitle || 'Untitled',
          reliability_score: audit.finalVerdict?.score ?? 0,
          promo_percentage: audit.promoShare?.percentage ?? 0,
          disclosure_status: audit.disclosure?.status || 'Unknown',
          verdict_badge: audit.finalVerdict?.worthTrusting || '',
          audit,
          added_at: new Date().toISOString(),
        };
      });
      campaignItemsStore.cmp_e2e_001 = added;
      const avgRel = Math.round(
        added.reduce((s, i) => s + i.reliability_score, 0) / added.length
      );
      const avgPromo = Math.round(
        added.reduce((s, i) => s + i.promo_percentage, 0) / added.length
      );
      campaignsStore = [
        {
          ...campaignsStore[0],
          item_count: added.length,
          avg_reliability: avgRel,
          avg_promo_share: avgPromo,
          flagged_count: 1,
        },
      ];
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ ...campaignsStore[0], items: added }),
      });
    });

    await page.route(`${API_BASE}/api/campaigns/cmp_e2e_001`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          ...campaignsStore[0],
          items: campaignItemsStore.cmp_e2e_001 || [],
        }),
      });
    });

    const urls = [
      'https://www.youtube.com/watch?v=e2eMockVid01',
      'https://www.youtube.com/post/UgkxE2EMockPost01',
    ];

    await page.route(`${API_BASE}/api/audit/batch`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          batch_id: 'e2e-batch-cmp',
          status: 'completed',
          total: 2,
          completed_count: 2,
          failed_count: 0,
          overall_progress: 100,
          items: [
            {
              index: 0,
              url: urls[0],
              platform: 'youtube',
              status: 'completed',
              progress: 100,
              step_label: 'Audit complete',
              result: MOCK_VIDEO_AUDIT_RESULT,
              error: null,
            },
            {
              index: 1,
              url: urls[1],
              platform: 'youtube',
              status: 'completed',
              progress: 100,
              step_label: 'Audit complete',
              result: MOCK_IMAGE_POST_RESULT,
              error: null,
            },
          ],
        }),
      });
    });

    await page.goto('/');
    await page.getByRole('tab', { name: /^Batch$/i }).click();
    await page.locator('#analyze-workspace textarea[name="batch_urls"]').fill(urls.join('\n'));
    await page.getByRole('button', { name: /Analyze All \(2\)/i }).click();

    await expect(page.getByRole('button', { name: /Save Batch to Campaign/i })).toBeVisible({
      timeout: 10000,
    });
    await page.getByRole('button', { name: /Save Batch to Campaign/i }).click();

    await page.locator('input[name="campaign_name"]').fill('Q1 Creator Review');
    await page.locator('input[name="campaign_brand"]').fill('Acme Tech');
    await page.getByRole('button', { name: /Create & Save/i }).click();
    await expect(page.getByText(/Created & saved/i)).toBeVisible();

    // Wait for modal to auto-close, then open Campaigns Workspace via account dropdown menu
    await expect(page.getByRole('dialog')).toBeHidden({ timeout: 5000 });
    await page.getByRole('button', { name: /Free account menu/i }).first().click();
    await page.getByRole('menuitem', { name: /^Campaigns$/i }).click();
    await expect(page.getByRole('heading', { name: 'Saved Campaigns' })).toBeVisible({
      timeout: 10000,
    });
    await page.getByText('Q1 Creator Review').click();

    const workspace = page.getByRole('region', { name: 'Campaign Workspace' });
    await expect(workspace.getByText('82/100', { exact: true })).toBeVisible();
    await expect(
      workspace.getByText('Mock E2E Tech Review — Sponsor & Claim Check')
    ).toBeVisible();

    // Click an audit item to reopen its full dossier without re-running
    await workspace.getByText('Mock E2E Tech Review — Sponsor & Claim Check').click();
    await expect(page.getByRole('button', { name: /Ask Follow-Up/i })).toBeVisible({
      timeout: 10000,
    });

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Saved Evidence badge, Re-run Fresh, Saved History search/delete, and Dispute submission', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.addInitScript(() => {
      window.localStorage.setItem('verity_access_token', 'mock-e2e-jwt-token');
      window.localStorage.setItem(
        'verity_user',
        JSON.stringify({
          id: 999,
          name: 'E2E Reviewer',
          email: 'reviewer@verity.local',
          plan: 'free',
          is_verified: true,
        })
      );
    });

    const cachedResult = {
      ...MOCK_VIDEO_AUDIT_RESULT,
      from_cache: true,
      cached_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(),
    };
    let sawForceRefresh = false;
    let feedbackPayload = null;
    let historyItems = [
      {
        id: 'hist-e2e-1',
        source_url: MOCK_VIDEO_AUDIT_RESULT.source_url,
        platform: 'YouTube',
        creator: '@e2e_mock_creator',
        title: 'Mock E2E Tech Review — Sponsor & Claim Check',
        reliability_score: 78,
        promo_percentage: 15,
        verdict_label: 'Mostly Reliable',
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ];

    await page.route(`${API_BASE}/api/auth/me`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 999,
            name: 'E2E Reviewer',
            email: 'reviewer@verity.local',
            plan: 'free',
            is_verified: true,
          },
        }),
      });
    });

    await page.route(`${API_BASE}/api/analyze`, async (route) => {
      const bodyStr = route.request().postData() || '';
      if (bodyStr.includes('force_refresh') && bodyStr.includes('true')) {
        sawForceRefresh = true;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-job-cached' }),
      });
    });

    await page.route(`${API_BASE}/api/status/e2e-job-cached`, async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          step_label: 'Loaded saved evidence',
          result: sawForceRefresh
            ? { ...MOCK_VIDEO_AUDIT_RESULT, from_cache: false }
            : cachedResult,
        }),
      });
    });

    await page.route(`${API_BASE}/api/history**`, async (route) => {
      const method = route.request().method();
      const url = route.request().url();
      if (method === 'DELETE' && url.includes('/hist-e2e-1')) {
        historyItems = [];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ deleted: true, id: 'hist-e2e-1' }),
        });
        return;
      }
      if (method === 'DELETE') {
        historyItems = [];
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ cleared: true, deleted_count: 1 }),
        });
        return;
      }
      if (url.includes('/hist-e2e-1')) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: 'hist-e2e-1',
            source_url: MOCK_VIDEO_AUDIT_RESULT.source_url,
            audit: MOCK_VIDEO_AUDIT_RESULT,
            chat_history: [],
            updated_at: new Date().toISOString(),
          }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ history: historyItems }),
      });
    });

    await page.route(`${API_BASE}/api/feedback`, async (route) => {
      feedbackPayload = route.request().postDataJSON();
      await route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'fb_e2e_123456',
          status: 'open',
          created_at: new Date().toISOString(),
        }),
      });
    });

    await page.goto('/');
    await page.fill(
      '#analyze-workspace input[name="audit_url"]',
      MOCK_VIDEO_AUDIT_RESULT.source_url
    );
    await page.click('#analyze-workspace button[type="submit"]');

    // 1. Saved Evidence badge + Re-run Fresh sends force_refresh: true
    await expect(page.getByText(/SAVED EVIDENCE/i)).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: /Re-run Fresh/i }).click();
    await expect(page.getByText(/SAVED EVIDENCE/i)).toBeHidden({ timeout: 10000 });
    expect(sawForceRefresh).toBe(true);

    // 2. Submit Overall Audit Dispute via ReportIssueModal
    await page.getByRole('button', { name: /Report \/ Dispute/i }).click();
    await expect(page.getByRole('dialog')).toBeVisible();
    await page.getByRole('button', { name: /Wrong stance \/ sarcasm/i }).click();
    await page
      .locator('textarea[name="dispute_note"]')
      .fill('The creator was debunking this claim rather than endorsing it.');
    await page.getByRole('button', { name: /Submit Dispute/i }).click();
    await expect(page.getByText(/Ref #fb_e2e_12345/i)).toBeVisible();
    expect(feedbackPayload?.issue_category).toBe('wrong_creator_stance');
    await page.getByRole('button', { name: /^Done$/i }).click();

    // 3. Open Saved History via account menu, search, and delete entry
    await page.getByRole('button', { name: /Free account menu/i }).first().click();
    await page.getByRole('menuitem', { name: /^Saved History$/i }).click();
    await expect(page.getByRole('heading', { name: /Saved Evidence & History/i })).toBeVisible({
      timeout: 10000,
    });
    await expect(
      page.getByRole('region', { name: /Saved Evidence and History/i }).getByText('@e2e_mock_creator')
    ).toBeVisible();
    await page.getByRole('button', { name: /Delete .* from history/i }).click();
    await expect(page.getByText(/No saved audits yet/i)).toBeVisible();

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('PDF & CSV Exports dispatch expected endpoints across Single, Batch, Campaign, and History', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.addInitScript(() => {
      window.localStorage.setItem('verity_access_token', 'mock-e2e-jwt-token');
      window.localStorage.setItem(
        'verity_user',
        JSON.stringify({
          id: 999,
          name: 'Export Tester',
          email: 'export@verity.local',
          plan: 'pro',
          is_verified: true,
        })
      );
    });

    const hitExports = [];
    const fakePdf = Buffer.from('%PDF-1.4\n%mock\n');
    const fakeCsv = Buffer.from('\uFEFFplatform,creator\nyoutube,@mock\n');

    await page.route(`${API_BASE}/api/auth/me`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 999, name: 'Export Tester', email: 'export@verity.local', plan: 'pro', is_verified: true },
        }),
      })
    );
    await page.route(`${API_BASE}/api/exports/pdf`, (r) => {
      const body = r.request().postDataJSON();
      hitExports.push(`pdf:${body?.mode}`);
      return r.fulfill({
        status: 200,
        contentType: 'application/pdf',
        headers: { 'Content-Disposition': 'attachment; filename="verity-test.pdf"' },
        body: fakePdf,
      });
    });
    await page.route(`${API_BASE}/api/exports/csv`, (r) => {
      const body = r.request().postDataJSON();
      hitExports.push(`csv:${body?.mode}`);
      return r.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        headers: { 'Content-Disposition': 'attachment; filename="verity-test.csv"' },
        body: fakeCsv,
      });
    });
    await page.route(`${API_BASE}/api/campaigns/cmp_exp_1/export**`, (r) => {
      const u = new URL(r.request().url());
      const fmt = u.searchParams.get('format') || 'pdf';
      hitExports.push(`campaign:${fmt}`);
      return r.fulfill({
        status: 200,
        contentType: fmt === 'csv' ? 'text/csv; charset=utf-8' : 'application/pdf',
        headers: { 'Content-Disposition': `attachment; filename="verity-cmp.${fmt}"` },
        body: fmt === 'csv' ? fakeCsv : fakePdf,
      });
    });
    await page.route(`${API_BASE}/api/history/export**`, (r) => {
      hitExports.push('history:csv');
      return r.fulfill({
        status: 200,
        contentType: 'text/csv; charset=utf-8',
        headers: { 'Content-Disposition': 'attachment; filename="verity-history.csv"' },
        body: fakeCsv,
      });
    });
    await page.route(`${API_BASE}/api/campaigns`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          campaigns: [
            {
              id: 'cmp_exp_1',
              name: 'Export Test Campaign',
              client_brand: 'BrandX',
              item_count: 1,
              avg_reliability: 78,
              avg_promo_share: 15,
              flagged_count: 1,
              updated_at: new Date().toISOString(),
            },
          ],
        }),
      })
    );
    await page.route(`${API_BASE}/api/campaigns/cmp_exp_1`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          id: 'cmp_exp_1',
          name: 'Export Test Campaign',
          client_brand: 'BrandX',
          item_count: 1,
          avg_reliability: 78,
          avg_promo_share: 15,
          flagged_count: 1,
          items: [
            {
              id: 'cit_1',
              platform: 'youtube',
              creator: '@e2e_mock_creator',
              title: MOCK_VIDEO_AUDIT_RESULT.videoTitle,
              reliability_score: 78,
              promo_percentage: 15,
              disclosure_status: 'Partially Disclosed',
              verdict_badge: 'Mostly Reliable',
              audit: MOCK_VIDEO_AUDIT_RESULT,
            },
          ],
        }),
      })
    );
    await page.route(`${API_BASE}/api/history**`, (r) => {
      if (r.request().url().includes('/export')) return r.fallback();
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          history: [
            {
              id: 'h_exp_1',
              source_url: MOCK_VIDEO_AUDIT_RESULT.source_url,
              platform: 'YouTube',
              creator: '@e2e_mock_creator',
              title: MOCK_VIDEO_AUDIT_RESULT.videoTitle,
              reliability_score: 78,
              promo_percentage: 15,
              verdict_label: 'Mostly Reliable',
              created_at: new Date().toISOString(),
            },
          ],
        }),
      });
    });
    await page.route(`${API_BASE}/api/analyze`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-exp-single' }),
      })
    );
    await page.route(`${API_BASE}/api/status/e2e-exp-single`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: MOCK_VIDEO_AUDIT_RESULT,
        }),
      })
    );
    await page.route(`${API_BASE}/api/audit/batch`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          batch_id: 'e2e-exp-batch',
          status: 'completed',
          total: 1,
          completed_count: 1,
          failed_count: 0,
          overall_progress: 100,
          items: [
            {
              index: 0,
              url: MOCK_VIDEO_AUDIT_RESULT.source_url,
              platform: 'youtube',
              status: 'completed',
              progress: 100,
              result: MOCK_VIDEO_AUDIT_RESULT,
            },
          ],
        }),
      })
    );

    await page.goto('/');

    // 1. Single Audit Export PDF + CSV
    await page.fill('#analyze-workspace input[name="audit_url"]', MOCK_VIDEO_AUDIT_RESULT.source_url);
    await page.click('#analyze-workspace button[type="submit"]');
    await expect(page.getByRole('button', { name: 'Export PDF' })).toBeVisible({ timeout: 10000 });
    await page.getByRole('button', { name: 'Export PDF' }).click();
    await page.getByRole('button', { name: 'CSV', exact: true }).click();
    await expect.poll(() => hitExports.includes('pdf:single') && hitExports.includes('csv:single')).toBe(true);

    // 2. Batch Audit Export PDF + CSV
    await page.getByRole('tab', { name: /^Batch$/i }).click();
    await page.locator('#analyze-workspace textarea[name="batch_urls"]').fill(MOCK_VIDEO_AUDIT_RESULT.source_url);
    await page.getByRole('button', { name: /Analyze All \(1\)/i }).click();
    const batchPanel = page.getByRole('region', { name: 'Batch forensic brief' });
    await expect(batchPanel.getByRole('button', { name: 'Export PDF' })).toBeVisible({ timeout: 10000 });
    await batchPanel.getByRole('button', { name: 'Export PDF' }).click();
    await batchPanel.getByRole('button', { name: 'Export CSV' }).click();
    await expect.poll(() => hitExports.includes('pdf:batch') && hitExports.includes('csv:batch')).toBe(true);

    // 3. Campaign Workspace Export PDF + CSV
    await page.getByRole('button', { name: /Pro account menu/i }).first().click();
    await page.getByRole('menuitem', { name: /^Campaigns$/i }).click();
    await page.getByText('Export Test Campaign').click();
    const cmpPanel = page.getByRole('region', { name: 'Campaign Workspace' });
    await expect(cmpPanel.getByRole('button', { name: 'Export PDF' })).toBeVisible({ timeout: 10000 });
    await cmpPanel.getByRole('button', { name: 'Export PDF' }).click();
    await cmpPanel.getByRole('button', { name: 'Export CSV' }).click();
    await expect.poll(() => hitExports.includes('campaign:pdf') && hitExports.includes('campaign:csv')).toBe(true);

    // 4. Saved History Export CSV
    await page.getByRole('button', { name: /Pro account menu/i }).first().click();
    await page.getByRole('menuitem', { name: /^Saved History$/i }).click();
    const histPanel = page.getByRole('region', { name: 'Saved Evidence and History' });
    await expect(histPanel.getByRole('button', { name: 'Export CSV' })).toBeVisible({ timeout: 10000 });
    await histPanel.getByRole('button', { name: 'Export CSV' }).click();
    await expect.poll(() => hitExports.includes('history:csv')).toBe(true);

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Enriched 4-pillar audit renders all trust sections and legacy cached audits degrade cleanly', async ({
    page,
  }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const enrichedAudit = {
      ...MOCK_VIDEO_AUDIT_RESULT,
      id: 'e2e-enriched-01',
      creator_stance: 'DEBUNKS',
      claims: [
        {
          id: 'c1',
          timestamp: '00:42',
          quote: 'Viral clip claims battery lasts 30 hours.',
          statement: 'Viral clip claims battery lasts 30 hours.',
          creator_stance: 'DEBUNKS',
          verdict: 'Unverified',
          confidence: 'Low',
          explanation: 'No independent primary benchmark confirms 30 hours.',
          sourceNote: 'Cross-checked against lab tests.',
          supporting_evidence: ['Manufacturer standby claim only.'],
          contradicting_evidence: ['Independent video loop averaged 14h.'],
          sources: [
            {
              title: 'GSMArena Lab Review',
              url: 'https://www.gsmarena.com/example-review',
              published_date: '2026-09-12',
            },
          ],
          uncertainty_reason: 'No reproducible third-party 30h test methodology published.',
        },
      ],
      promotional_timeline: [
        {
          start_ts: '01:00',
          end_ts: '01:20',
          brand_or_product: 'AcmePhone',
          signal_type: 'product_appearance_only',
          disclosure_detected: false,
          classification: 'Potential promotional signal',
          reasoning: 'Device appears on desk with no affiliate link or sponsorship evidence.',
        },
      ],
      reliability_breakdown: {
        overall_score: 84,
        methodology_version: 'verity-score-v1',
        scoring_note: '40% Factual · 25% Evidence · 20% Disclosure · 15% Manipulation',
        components: [
          { key: 'factual_accuracy', label: 'Factual Accuracy', score: 88, weight_pct: 40, impact: 'positive', explanation: 'Creator stance (DEBUNKS) separates critique from endorsement.' },
          { key: 'evidence_quality', label: 'Evidence Quality', score: 75, weight_pct: 25, impact: 'positive', explanation: '1 source link cited, 6 frames inspected.' },
          { key: 'disclosure_transparency', label: 'Disclosure Transparency', score: 88, weight_pct: 20, impact: 'positive', explanation: 'Passive mention only; no undisclosed sponsorship.' },
          { key: 'manipulation_signals', label: 'Manipulation Signals', score: 90, weight_pct: 15, impact: 'positive', explanation: 'No deceptive urgency signals.' },
        ],
      },
      analysis_coverage: {
        audio_transcription: { status: 'completed', method: 'youtube_captions', word_count: 340 },
        visual_frames_inspected: 6,
        ocr_available: true,
        sources_checked_count: 1,
        source_domains: ['gsmarena.com'],
        unverified_parts: ['1 claim lacked verifiable primary sources.'],
      },
      finalVerdict: { ...MOCK_VIDEO_AUDIT_RESULT.finalVerdict, score: 84 },
    };

    let returnLegacy = false;
    await page.route(`${API_BASE}/api/analyze`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ job_id: 'e2e-4pillar-job' }),
      })
    );
    await page.route(`${API_BASE}/api/status/e2e-4pillar-job`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          status: 'completed',
          progress: 100,
          step_label: 'Audit complete',
          result: returnLegacy ? MOCK_VIDEO_AUDIT_RESULT : enrichedAudit,
        }),
      })
    );

    await page.goto('/');
    await page.fill('#analyze-workspace input[name="audit_url"]', MOCK_VIDEO_AUDIT_RESULT.source_url);
    await page.click('#analyze-workspace button[type="submit"]');

    // Verify Pillars 2, 3, and 4 immediately
    await expect(page.getByText('Reliability Breakdown')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Factual Accuracy')).toBeVisible();
    await expect(page.getByText('PROMOTIONAL EVIDENCE TIMELINE')).toBeVisible();
    await expect(page.getByText('Potential promotional signal')).toBeVisible();
    await expect(page.getByText('COVERAGE & LIMITATIONS')).toBeVisible();
    await expect(
      page.getByRole('region', { name: 'Coverage and Limitations' }).getByText('6 frames')
    ).toBeVisible();
    await expect(page.getByText('1 claim lacked verifiable primary sources.')).toBeVisible();

    // Expand details and verify Pillar 1 (Unverified filter pill, stance, evidence, source date, uncertainty)
    await page.getByRole('button', { name: /Click for More Details/i }).click();
    await expect(page.getByRole('button', { name: /Unverified \(1\)/i })).toBeVisible();
    await expect(page.getByText('Debunks', { exact: true })).toBeVisible();
    await expect(page.getByText('Manufacturer standby claim only.')).toBeVisible();
    await expect(page.getByText('Independent video loop averaged 14h.')).toBeVisible();
    await expect(page.getByRole('link', { name: /GSMArena Lab Review/i })).toBeVisible();
    await expect(page.getByText('2026-09-12')).toBeVisible();
    await expect(page.getByText(/No reproducible third-party 30h/i)).toBeVisible();

    // Verify legacy cached audit renders cleanly with fallback message
    returnLegacy = true;
    await page.getByRole('button', { name: /New Audit/i }).click();
    await page.fill('#analyze-workspace input[name="audit_url"]', MOCK_VIDEO_AUDIT_RESULT.source_url);
    await page.click('#analyze-workspace button[type="submit"]');
    await expect(page.getByText(/Legacy audit snapshot/i)).toBeVisible({ timeout: 10000 });

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Creator Watchlists add, edit note, batch audit trigger, and remove entry', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (e) => pageErrors.push(e.message));

    const watchlistStore = [];
    let batchCalledUrls = null;

    await page.addInitScript(() => {
      localStorage.setItem('verity_access_token', 'e2e-mock-token');
      localStorage.setItem(
        'verity_auth_user',
        JSON.stringify({ id: 42, name: 'QA Tester', email: 'qa@verity.local', plan: 'pro', is_verified: true })
      );
    });

    await page.route(`${API_BASE}/api/auth/me`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: { id: 42, name: 'QA Tester', email: 'qa@verity.local', plan: 'pro', is_verified: true },
        }),
      })
    );
    await page.route(`${API_BASE}/api/history*`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ items: [], total: 0 }) })
    );
    await page.route(`${API_BASE}/api/campaigns*`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ campaigns: [] }) })
    );
    await page.route(`${API_BASE}/api/watchlists`, async (r) => {
      if (r.request().method() === 'GET') {
        return r.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ watchlist: watchlistStore }),
        });
      }
      if (r.request().method() === 'POST') {
        const body = r.request().postDataJSON();
        const entry = {
          id: 'wl-e2e-1',
          handle: String(body.handle || '').replace(/^@+/, '').toLowerCase(),
          display_handle: '@' + String(body.handle || '').replace(/^@+/, ''),
          platform: body.platform || 'youtube',
          notes: body.notes || '',
          created_at: '2026-12-25T10:00:00Z',
          updated_at: '2026-12-25T10:00:00Z',
          audits_count: 2,
          avg_reliability: 89,
          avg_promo_share: 10,
          latest_verdict: 'Mostly Reliable',
          latest_source_url: 'https://www.youtube.com/watch?v=e2ewatch1',
          last_audited_at: '2026-12-24T10:00:00Z',
          open_disputes_count: 0,
        };
        watchlistStore.splice(0, watchlistStore.length, entry);
        return r.fulfill({ status: 201, contentType: 'application/json', body: JSON.stringify(entry) });
      }
      return r.continue();
    });
    await page.route(`${API_BASE}/api/watchlists/wl-e2e-1`, async (r) => {
      if (r.request().method() === 'PATCH') {
        const body = r.request().postDataJSON();
        if (watchlistStore[0]) {
          watchlistStore[0] = { ...watchlistStore[0], notes: body.notes, platform: body.platform };
        }
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(watchlistStore[0]) });
      }
      if (r.request().method() === 'DELETE') {
        watchlistStore.length = 0;
        return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ deleted: true, id: 'wl-e2e-1' }) });
      }
      return r.continue();
    });
    await page.route(`${API_BASE}/api/audit/batch`, async (r) => {
      const body = r.request().postDataJSON();
      batchCalledUrls = body.urls;
      return r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          batch_id: 'e2e-wl-batch',
          total: 1,
          items: [{ index: 0, url: body.urls[0], status: 'completed', progress: 100, result: MOCK_VIDEO_AUDIT_RESULT }],
        }),
      });
    });
    await page.route(`${API_BASE}/api/audit/batch/e2e-wl-batch`, (r) =>
      r.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          batch_id: 'e2e-wl-batch',
          status: 'completed',
          total: 1,
          completed: 1,
          failed: 0,
          items: [{ index: 0, url: 'https://www.youtube.com/watch?v=e2ewatch1', status: 'completed', progress: 100, result: MOCK_VIDEO_AUDIT_RESULT }],
        }),
      })
    );

    await page.goto('/');
    // Open Watchlist from account dropdown
    await page.getByRole('button', { name: /account menu/i }).first().click();
    await page.getByRole('menuitem', { name: /^Watchlist$/i }).click();
    await expect(page.getByRole('heading', { name: 'Creator Watchlists' })).toBeVisible({ timeout: 10000 });

    // Add creator
    await page.getByLabel('Creator handle').fill('@aevytv');
    await page.getByLabel('Creator platform').selectOption('youtube');
    await page.getByLabel('Watchlist note').fill('Initial check');
    await page.getByRole('button', { name: /Add Creator/i }).click();
    await expect(page.getByRole('heading', { name: '@aevytv' })).toBeVisible();
    await expect(page.getByText('Avg 89/100')).toBeVisible();
    await expect(page.getByText('10% promo')).toBeVisible();

    // Update note
    await page.getByRole('button', { name: /Edit note for @aevytv/i }).click();
    await page.getByLabel('Edit watchlist note').fill('Q4 fintech monitor');
    await page.getByRole('button', { name: /^Save$/i }).click();
    await expect(page.getByText('Q4 fintech monitor')).toBeVisible();

    // Trigger Batch Audit Watched URLs
    await page.getByRole('button', { name: /Batch Audit Watched URLs \(1\)/i }).click();
    await expect.poll(() => batchCalledUrls).toEqual(['https://www.youtube.com/watch?v=e2ewatch1']);

    // Re-open Watchlist and remove creator (scroll back up so the active account menu is in viewport)
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(250);
    const menuBtn = page.getByRole('button', { name: /account menu/i }).last();
    await menuBtn.click();
    await page.getByRole('menuitem', { name: /^Watchlist$/i }).click();
    await expect(page.getByRole('heading', { name: '@aevytv' })).toBeVisible();
    await page.getByRole('button', { name: /Remove @aevytv from watchlist/i }).click();
    await expect(page.getByText('No creators watched yet')).toBeVisible();

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Tool Finder displays all 11 extracted tools with count badge and expand toggle', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const elevenTools = [
      { name: 'Vercel', url: 'https://vercel.com/', domain: 'vercel.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Frontend cloud deployment.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 1.' },
      { name: 'Supabase', url: 'https://supabase.com/', domain: 'supabase.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Open-source Postgres platform.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 2.' },
      { name: 'Clerk', url: 'https://clerk.com/', domain: 'clerk.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Drop-in user authentication.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 2.' },
      { name: 'GitHub Copilot', url: 'https://github.com/features/copilot', domain: 'github.com', resource_type: 'AI Model', match_type: 'exact_match', summary: 'AI pair programmer.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 3.' },
      { name: 'Figma', url: 'https://figma.com/', domain: 'figma.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Collaborative UI design.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 3.' },
      { name: 'Stripe', url: 'https://stripe.com/', domain: 'stripe.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Payments infrastructure.', pricing_note: 'Pay as you go', why_it_matches: 'Featured on slide 4.' },
      { name: 'Resend', url: 'https://resend.com/', domain: 'resend.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Email API for developers.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 4.' },
      { name: 'PostHog', url: 'https://posthog.com/', domain: 'posthog.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Product analytics suite.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 5.' },
      { name: 'Sentry', url: 'https://sentry.io/', domain: 'sentry.io', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Application error tracking.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 5.' },
      { name: 'Kit', url: 'https://kit.com/', domain: 'kit.com', resource_type: 'Web Tool', match_type: 'exact_match', summary: 'Creator email marketing.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 6.' },
      { name: 'nextwork', url: 'https://nextwork.org/', domain: 'nextwork.org', resource_type: 'Official Guide', match_type: 'exact_match', summary: 'Hands-on cloud projects.', pricing_note: 'Free tier', why_it_matches: 'Featured on slide 6.' },
    ];

    const multiToolAuditResult = {
      ...MOCK_VIDEO_AUDIT_RESULT,
      platform: 'Instagram Carousel',
      creator: '@devstack_e2e',
      tool_finder: {
        detected: true,
        subcategory: 'comment_gated_tech_tool',
        is_comment_gated: true,
        bait_cta_quote: 'Comment STACK for all 11 links',
        headline: "Skip the comment. Here's the direct link.",
        prioritized: false,
        tools: elevenTools,
      },
    };

    await page.route(`${API_BASE}/api/auth/providers`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: true, github: true, oauth_base_url: API_BASE }) })
    );
    await page.route(`${API_BASE}/api/analyze`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ job_id: 'e2e-11-tools-job' }) })
    );
    await page.route(`${API_BASE}/api/status/e2e-11-tools-job`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'completed', progress: 100, step: 'Complete', result: multiToolAuditResult }) })
    );

    await page.goto('/');
    const input = page.getByPlaceholder(/Paste Instagram, YouTube, Reddit, or X/i).first();
    await input.fill('https://www.instagram.com/p/E2E11ToolsTest/');
    await page.getByRole('button', { name: /^Analyze$/i }).first().click();

    await expect(page.getByTestId('tool-finder-count-badge')).toHaveText('11 TOOLS FOUND', { timeout: 10000 });
    await expect(page.getByRole('heading', { name: 'Vercel' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Stripe' })).toBeVisible();

    const showAllBtn = page.getByRole('button', { name: /Show all 11 tools/i });
    await expect(showAllBtn).toBeVisible();
    await showAllBtn.click();

    for (const tool of elevenTools) {
      await expect(page.getByRole('heading', { name: tool.name, exact: true })).toBeVisible();
    }

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, 'Horizontal overflow detected').toBe(false);
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Instagram /p/ video and image-only posts omit removed Download MP4 proxy button', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const igPVideoResult = {
      ...MOCK_VIDEO_AUDIT_RESULT,
      id: 'e2e-ig-p-video',
      sourceType: 'instagram',
      source_type: 'instagram',
      sourcePlatformLabel: 'Instagram Reel',
      source_url: 'https://www.instagram.com/p/DhGi2o2tov5/',
      canonical_url: 'https://www.instagram.com/p/DhGi2o2tov5/',
      durationLabel: '00:48',
      is_video: true,
    };

    const igPImageResult = {
      ...MOCK_IMAGE_POST_RESULT,
      id: 'e2e-ig-p-image',
      sourceType: 'instagram',
      source_type: 'instagram',
      sourcePlatformLabel: 'Instagram Post',
      source_url: 'https://www.instagram.com/p/PhotoOnly123/',
      canonical_url: 'https://www.instagram.com/p/PhotoOnly123/',
      durationLabel: 'Image Post',
      is_video: false,
      is_image_post: true,
    };

    await page.route(`${API_BASE}/api/auth/providers`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: true, github: true, oauth_base_url: API_BASE }) })
    );
    await page.route(`${API_BASE}/api/analyze`, async (r) => {
      const rawBody = r.request().postData() || '';
      const jobId = rawBody.includes('PhotoOnly123') ? 'e2e-ig-img-job' : 'e2e-ig-vid-job';
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ job_id: jobId }) });
    });
    await page.route(`${API_BASE}/api/status/e2e-ig-vid-job`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'completed', progress: 100, step: 'Complete', result: igPVideoResult }) })
    );
    await page.route(`${API_BASE}/api/status/e2e-ig-img-job`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'completed', progress: 100, step: 'Complete', result: igPImageResult }) })
    );

    // 1. Instagram /p/ video classifies as Instagram Reel and does NOT show removed Download MP4 button
    await page.goto('/');
    await page.getByPlaceholder(/Paste Instagram, YouTube, Reddit, or X/i).first().fill('https://www.instagram.com/p/DhGi2o2tov5/');
    await page.getByRole('button', { name: /^Analyze$/i }).first().click();
    await expect(page.getByText('Instagram Reel').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /Download MP4/i })).toHaveCount(0);

    // 2. Instagram /p/ image-only post classifies as Instagram Post and hides Download MP4
    await page.goto('/');
    await page.getByPlaceholder(/Paste Instagram, YouTube, Reddit, or X/i).first().fill('https://www.instagram.com/p/PhotoOnly123/');
    await page.getByRole('button', { name: /^Analyze$/i }).first().click();
    await expect(page.getByText('Instagram Post').first()).toBeVisible({ timeout: 10000 });
    await expect(page.getByRole('button', { name: /Download MP4/i })).toHaveCount(0);

    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
  });

  test('High-accuracy 100% Self-Promo audit aligns verdict pill, Claim Score, and timeline badges', async ({ page }) => {
    const consoleErrors = [];
    const pageErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    const selfPromoAuditResult = {
      ...MOCK_VIDEO_AUDIT_RESULT,
      id: 'e2e-self-promo-83',
      creatorHandle: '@founder_agency',
      videoTitle: 'How Our Agency Ships Production AI Apps',
      promoShare: {
        percentage: 100,
        totalDuration: '01:00',
        promoRange: '00:00 – 01:00',
        sponsorWindows: [
          { start: '00:00', end: '01:00', label: 'Founder Agency Services', type: 'self_promo' },
        ],
      },
      disclosure: {
        status: 'Self-Promo',
        variant: 'info',
        details: 'Creator promotes their own agency throughout; claims are factually accurate.',
        explanation: 'Creator promotes their own agency throughout; claims are factually accurate.',
      },
      authenticity: {
        verdictLabel: 'Verified Claims',
        variant: 'success',
        summaryText: '1 Verified · 0 Exaggerated · 0 Misleading',
        counts: { verified: 1, exaggerated: 0, misleading: 0 },
      },
      finalVerdict: {
        score: 83,
        worthTrusting: 'Worth Trusting',
        trustVariant: 'success',
        takeaway: 'Claims are factually accurate, though the entire video promotes the creator’s own service.',
      },
      reliability_breakdown: {
        overall_score: 83,
        methodology_version: 'verity-score-v1',
        scoring_note: '40% Factual · 25% Evidence · 20% Disclosure · 15% Manipulation',
        components: [
          { key: 'factual_accuracy', label: 'Factual Accuracy', score: 100, weight_pct: 40, impact: 'positive', explanation: '1 verified, 0 exaggerated, 0 misleading, 0 unverified.' },
          { key: 'evidence_quality', label: 'Evidence Quality', score: 62, weight_pct: 25, impact: 'neutral', explanation: '1 source link(s) cited.' },
          { key: 'disclosure_transparency', label: 'Disclosure Transparency', score: 76, weight_pct: 20, impact: 'positive', explanation: 'Creator promotes their own product or funnel.' },
          { key: 'manipulation_signals', label: 'Manipulation Signals', score: 100, weight_pct: 15, impact: 'positive', explanation: 'No manipulation signals detected.' },
        ],
      },
      promotional_timeline: [
        {
          start_ts: '00:00',
          end_ts: '01:00',
          brand_or_product: 'Founder Agency Services',
          signal_type: 'direct_cta_funnel',
          disclosure_detected: false,
          classification: 'Own Product / Service',
          is_self_promo: true,
          reasoning: 'Creator promotes their own product, agency, or service.',
        },
      ],
    };

    await page.route(`${API_BASE}/api/auth/providers`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: true, github: true, oauth_base_url: API_BASE }) })
    );
    await page.route(`${API_BASE}/api/analyze`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ job_id: 'e2e-self-promo-job' }) })
    );
    await page.route(`${API_BASE}/api/status/e2e-self-promo-job`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'completed', progress: 100, step: 'Complete', result: selfPromoAuditResult }) })
    );

    await page.goto('/');
    await page.getByPlaceholder(/Paste Instagram, YouTube, Reddit, or X/i).first().fill('https://www.youtube.com/watch?v=selfPromo83');
    await page.getByRole('button', { name: /^Analyze$/i }).first().click();

    await expect(page.getByTestId('final-verdict-pill')).toHaveText('Factually Sound · Self-Promo', { timeout: 10000 });
    await expect(page.getByTestId('claim-score-value')).toHaveText('100/100');
    await expect(page.getByText('Own Product / Service')).toBeVisible();
    await expect(page.getByText('No disclosure detected')).toHaveCount(0);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, 'Horizontal overflow detected').toBe(false);
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
  });

  test('Skip the Comment renders 6 YOUTUBE VIDEO resources with badge and direct links', async ({ page }) => {
    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    const sixVideos = [
      { name: 'But what is a neural network?', url: 'https://www.youtube.com/watch?v=aircAruvnKk', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: '3Blue1Brown visual intro.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
      { name: 'Intro to Large Language Models', url: 'https://www.youtube.com/watch?v=zjkBMFhNj_g', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: 'Andrej Karpathy overview.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
      { name: 'Attention is all you need explained', url: 'https://www.youtube.com/watch?v=kCc8FmEb1nY', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: 'Transformer walkthrough.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
      { name: 'CS50 AI Full Lecture', url: 'https://www.youtube.com/watch?v=5NgNicANyqM', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: 'Harvard AI course intro.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
      { name: 'System Design Primer', url: 'https://www.youtube.com/watch?v=i53Gi_K3o7I', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: 'Architecture fundamentals.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
      { name: 'Git in 100 Seconds', url: 'https://www.youtube.com/watch?v=hwP7WQkmECE', domain: 'youtube.com', resource_type: 'YouTube Video', match_type: 'exact_match', summary: 'Fireship fast guide.', pricing_note: 'Free', why_it_matches: 'Title matched frame OCR.' },
    ];

    const videoResourceAudit = {
      id: 'audit-e2e-6-yt-videos',
      analyzedAt: '2026-12-26T08:00:00Z',
      sourceType: 'instagram',
      platform: 'Instagram Reel',
      sourcePlatformLabel: 'Instagram Reel',
      sourceLabel: 'https://www.instagram.com/reel/E2E6YouTubeVideos/',
      source_url: 'https://www.instagram.com/reel/E2E6YouTubeVideos/',
      creator: '@itsmattfoster',
      creatorHandle: '@itsmattfoster',
      title: '6 free YouTube videos to learn AI fast',
      videoTitle: '6 free YouTube videos to learn AI fast',
      durationLabel: '00:42',
      durationSeconds: 42,
      is_video: true,
      promoShare: { percentage: 0, promoRange: 'No promo detected', totalDuration: '00:42', summary: 'Pure educational recommendation.', segments: [] },
      sponsorWindows: [],
      disclosure: { status: '100% Organic', variant: 'success', details: 'No sponsor detected.' },
      authenticity: { verdictLabel: 'High Credibility', variant: 'success', counts: { verified: 1, exaggerated: 0, misleading: 0, unverified: 0 } },
      claims: [],
      redFlags: [],
      finalVerdict: { worthTrusting: 'Solid Watch', trustVariant: 'success', score: 90, takeaway: 'Curated free video list.' },
      transcript: [{ timestamp: '00:35', text: 'Comment LEARN and I will send the videos.' }],
      content_subcategory: 'comment_gated_tech_tool',
      ocr_media_items: sixVideos.map((v, i) => ({ title: v.name, creator: '', duration: '', timestamp: `00:0${i + 1}`, resource_type: 'youtube_video' })),
      tool_finder: {
        detected: true,
        subcategory: 'comment_gated_tech_tool',
        is_comment_gated: true,
        bait_cta_quote: 'Comment LEARN and I will send the videos.',
        headline: "Skip the comment. Here's the direct link.",
        prioritized: false,
        tools: sixVideos,
      },
    };

    await page.route(`${API_BASE}/api/auth/providers`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ google: true, github: true, oauth_base_url: API_BASE }) })
    );
    await page.route(`${API_BASE}/api/analyze`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ job_id: 'e2e-6-yt-job' }) })
    );
    await page.route(`${API_BASE}/api/status/e2e-6-yt-job`, (r) =>
      r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ status: 'completed', progress: 100, step: 'Complete', result: videoResourceAudit }) })
    );

    await page.goto('/');
    await page.getByPlaceholder(/Paste Instagram, YouTube, Reddit, or X/i).first().fill('https://www.instagram.com/reel/E2E6YouTubeVideos/');
    await page.getByRole('button', { name: /^Analyze$/i }).first().click();

    await expect(page.getByTestId('tool-finder-count-badge')).toHaveText('6 RESOURCES FOUND', { timeout: 10000 });
    const ytBadges = page.getByText('YouTube Video', { exact: true });
    await expect(ytBadges).toHaveCount(6);
    const openLinks = page.getByRole('link', { name: /Open Direct Link/i });
    await expect(openLinks).toHaveCount(6);

    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > document.documentElement.clientWidth);
    expect(overflow, 'Horizontal overflow detected').toBe(false);
    expect(pageErrors, `Uncaught page errors: ${pageErrors.join(' | ')}`).toHaveLength(0);
    expect(consoleErrors, `Console errors: ${consoleErrors.join(' | ')}`).toHaveLength(0);
  });
});
