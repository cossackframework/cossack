import { test, expect, type Page } from '@playwright/test';
import { waitForHydration } from '../fixtures/helpers';

test('Components demo loads and hydrates without browser errors', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });
  page.on('pageerror', (error) => errors.push(String(error)));
  await page.goto('/components-demo');
  await waitForHydration(page);
  await page.evaluate(() => new Promise<void>((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
  }));
  expect(errors).toEqual([]);
  await expect(page.locator('svg[viewBox="0 0 16 16"]').first()).toBeAttached();
});

test.describe('Components demo: static rendering', () => {
  test.describe.configure({ mode: 'serial' });
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
    await page.goto('/components-demo');
    await waitForHydration(page);
  });

  test.afterAll(async () => {
    await page.close();
  });

    test('renders all button variants', async () => {
      const body = await page.locator('body').textContent();
      expect(body).toContain('Primary');
      expect(body).toContain('Secondary');
      expect(body).toContain('Outline');
      expect(body).toContain('Ghost');
      expect(body).toContain('Delete');
      await expect(page.locator('button:has-text("Disabled")')).toBeDisabled();
    });

    test('applies token-driven classes to buttons', async () => {
      const uiButtons = page.locator('button.cs-button');
      const count = await uiButtons.count();
      expect(count).toBeGreaterThanOrEqual(5);

      await expect(page.locator('button.cs-button--destructive:has-text("Delete")').first()).toBeVisible();
      await expect(page.locator('button.cs-button--outline:has-text("Outline")').first()).toBeVisible();
    });

    test('renders all badge variants', async () => {
      for (const label of ['Active', 'Pending', 'Failed', 'Recommended']) {
        await expect(page.locator(`span.cs-badge:has-text("${label}")`).first()).toBeVisible();
      }
    });

    test('renders labelled inputs', async () => {
      await expect(page.locator('label.cs-label:has-text("Email")')).toBeVisible();
      await expect(page.locator('#email-demo')).toHaveAttribute('type', 'email');
      await expect(page.locator('input.cs-input--error')).toBeVisible();
    });

    test('renders all static alert variants without live announcements', async () => {
      const alerts = page.locator('.cs-alert');
      await expect(alerts).toHaveCount(4);
      for (const [variant, title] of [['default', 'Heads up'], ['success', 'Success'], ['warning', 'Warning'], ['destructive', 'Error']]) {
        const alert = page.locator(`.cs-alert--${variant}`);
        await expect(alert).toBeVisible();
        await expect(alert).toContainText(title);
        await expect(alert).not.toHaveAttribute('role');
        await expect(alert).not.toHaveAttribute('aria-live');
      }
    });

    test('renders the card with header/body/footer slots', async () => {
      await expect(page.locator('.cs-card-header:has-text("Plan: Pro")')).toBeVisible();
      await expect(page.locator('.cs-card-body:has-text("Unlimited projects")')).toBeVisible();
      await expect(page.locator('.cs-card-footer')).toBeVisible();
    });

    test('renders Solar icons as inline svg', async () => {
      const labeled = page.locator('svg[role="img"][aria-label="Arrow right"]');
      await expect(labeled).toBeVisible();

      const svgs = page.locator('svg.cs-icon');
      expect(await svgs.count()).toBeGreaterThanOrEqual(7);
    });

    test('icon paths are real SVG geometry (namespace + stroke)', async () => {
      const data = await page.evaluate(() => {
        const path = document.querySelector('svg.cs-icon path') as unknown as SVGPathElement | null;
        if (!path) return { ok: false, reason: 'no path element' };
        const isReal = path instanceof SVGPathElement;
        let length: number | null = null;
        try { length = isReal ? path.getTotalLength() : null; } catch {}
        return {
          ok: isReal && length !== null && length > 0,
          isSVGPathElement: isReal,
          namespace: (path as Element).namespaceURI,
          totalLength: length,
          computedStroke: getComputedStyle(path as Element).stroke,
        };
      });
      expect(data.ok, JSON.stringify(data)).toBe(true);
      expect(data.computedStroke).not.toBe('none');
    });

    test('bordered elements render a non-zero border', async () => {
      const widths = await page.evaluate(() => {
        const bw = (el: Element | null) =>
          el ? parseFloat(getComputedStyle(el).borderWidth) : -1;
        return {
          outlineBtn: bw(document.querySelector('button.cs-button--outline')),
          input: bw(document.querySelector('input.cs-input')),
          card: bw(document.querySelector('.cs-card')),
          alert: bw(document.querySelector('.cs-alert--default')),
        };
      });
      for (const [name, w] of Object.entries(widths)) {
        expect(w, `${name} border-width should be > 0`).toBeGreaterThan(0);
      }
    });

    test('theme tokens produce a non-default background on the primary button', async () => {
      const primary = page.locator('button.cs-button.bg-primary').first();
      const bg = await primary.evaluate(
        (el) => getComputedStyle(el).backgroundColor,
      );
      expect(bg).not.toBe('rgba(0, 0, 0, 0)');
      expect(bg).not.toBe('transparent');
    });

    test('every variant utility is generated (regression guard for @source)', async () => {
      const checks = await page.evaluate(() => {
        const bg = (el: Element | null) =>
          el ? getComputedStyle(el).backgroundColor : 'missing';
        return {
          primary: bg(document.querySelector('button.cs-button.bg-primary')),
          secondary: bg(document.querySelector('button.cs-button--secondary')),
          destructive: bg(document.querySelector('button.cs-button--destructive')),
          success: bg(document.querySelector('span.cs-badge--success')),
          warning: bg(document.querySelector('span.cs-badge--warning')),
          destructiveBadge: bg(document.querySelector('span.cs-badge--destructive')),
        };
      });
      for (const [name, value] of Object.entries(checks)) {
        expect(value, `${name} should not be transparent`).not.toBe('rgba(0, 0, 0, 0)');
        expect(value, `${name} should not be transparent`).not.toBe('transparent');
      }
    });

    test('extended form primitives render their native elements', async () => {
      await expect(page.locator('textarea.cs-textarea#bio')).toBeVisible();

      const select = page.locator('select.cs-native-select__input#country');
      await expect(select).toBeVisible();
      expect(await select.locator('option').count()).toBeGreaterThanOrEqual(3);

      await expect(page.locator('.cs-checkbox input[type="checkbox"]')).toBeChecked();
      const switches = page.locator('label.cs-switch input.cs-switch__input[role="switch"]');
      expect(await switches.count()).toBeGreaterThanOrEqual(1);
      await expect(switches.first()).toBeAttached();
      await expect(switches.first()).toHaveAttribute('type', 'checkbox');
      await expect(page.locator('label.cs-switch').first()).toBeVisible();

      await expect(page.locator('svg.cs-spinner.animate-spin').first()).toBeVisible();
    });

    test('avatar, separator, skeleton, progress render', async () => {
      expect(await page.locator('.cs-avatar').count()).toBeGreaterThanOrEqual(2);
      await expect(page.locator('.cs-separator--vertical')).toBeVisible();
      await expect(page.locator('.cs-skeleton.animate-pulse')).toBeVisible();
      const bars = page.locator('.cs-progress[role="progressbar"]');
      expect(await bars.count()).toBeGreaterThanOrEqual(3);
    });

    test('avatar group stacks avatars with overflow counter', async () => {
      const group = page.locator('.cs-avatar-group').first();
      await expect(group).toBeVisible();
      const avatars = group.locator('.cs-avatar-group__item .cs-avatar');
      expect(await avatars.count()).toBe(4);
      await expect(group.locator('.cs-avatar-group__overflow [aria-hidden="true"]')).toHaveText('+2');
      await expect(group.locator('.cs-avatar-group__overflow .sr-only')).toHaveText('2 more people');
      const squareGroup = page.locator('.cs-avatar-group').nth(1);
      await expect(squareGroup.locator('.cs-avatar-group__item .cs-avatar')).toHaveCount(3);
      await expect(squareGroup.locator('.cs-avatar-group__overflow [aria-hidden="true"]')).toHaveText('+2');
      await expect(squareGroup.locator('.cs-avatar-group__overflow .sr-only')).toHaveText('2 more people');
    });

    test('radio group renders native radios and slider renders range input', async () => {
      const radios = page.locator('.cs-radio-group input[type="radio"]');
      expect(await radios.count()).toBeGreaterThanOrEqual(3);

      await expect(page.locator('.cs-radio-group input[value="pro"]')).toBeChecked();

      await expect(page.locator('input.cs-slider[type="range"]')).toBeVisible();
    });

    test('table renders with striped styling', async () => {
      const table = page.locator('table.cs-table__element');
      await expect(table).toBeVisible();
      expect(await table.locator('tbody tr').count()).toBeGreaterThanOrEqual(2);
      await expect(table.locator('.cs-badge--success:has-text("Active")')).toBeVisible();
    });

    test('typography renders semantic heading and blockquote elements', async () => {
      await expect(page.locator('.cs-typography--h1')).toBeVisible();
      await expect(page.locator('.cs-typography--blockquote')).toBeVisible();
      await expect(page.locator('.cs-typography--ul')).toBeVisible();
    });

    test('native select and input group render their native elements', async () => {
      await expect(page.locator('select.cs-native-select__input').first()).toBeVisible();
      expect(await page.locator('select.cs-native-select__input option').count()).toBeGreaterThanOrEqual(3);
      await expect(page.locator('.cs-input-group__input')).toHaveCount(3);
      await expect(page.locator('.cs-input-group__prefix:has-text("@")')).toBeAttached();
      await expect(page.locator('.cs-input-group__suffix:has-text("USD")')).toBeAttached();
    });

    test('item primitive renders media, content, and trailing slots', async () => {
      const items = page.locator('.cs-item');
      expect(await items.count()).toBe(3);
      await expect(items.first().locator('.cs-avatar')).toBeAttached();
      await expect(items.first().locator('.cs-item__trailing .cs-badge')).toBeAttached();
    });
});

test.describe('Components demo: interactions', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/components-demo');
    await page.waitForSelector('h1:has-text("Components Demo")');
    // The h1 comes from SSR, so it does not show that hydration is complete.
    await waitForHydration(page);
  });

    test('input, native select, and outline button share transparent light and dark surfaces', async ({
      page,
    }) => {
      const readBackgrounds = () => page.evaluate(() => {
        const background = (selector: string) =>
          getComputedStyle(document.querySelector(selector)!).backgroundColor;
        return {
          input: background('#surface-input'),
          select: background('#surface-select'),
          button: background('#surface-button'),
        };
      });

      await page.evaluate(() => document.documentElement.classList.remove('dark'));
      const light = await readBackgrounds();
      await page.evaluate(() => document.documentElement.classList.add('dark'));
      const dark = await readBackgrounds();

      expect(new Set(Object.values(light))).toEqual(new Set(['rgba(0, 0, 0, 0)']));
      expect(new Set(Object.values(dark))).toEqual(new Set(['rgba(0, 0, 0, 0)']));
    });

    test('modal opens via button and closes via Cancel', async ({ page }) => {
      await expect(page.locator('dialog.cs-modal')).not.toHaveAttribute('open');

      await page.locator('button:has-text("Open modal")').click();
      await expect(page.locator('dialog.cs-modal')).toHaveAttribute('open', '');

      await expect(page.locator('dialog.cs-modal h3:has-text("Confirm action")')).toBeVisible();

      await page.locator('dialog.cs-modal button:has-text("Cancel")').click();
      await expect(page.locator('dialog.cs-modal')).not.toHaveAttribute('open');
    });

    test('accordion toggles open state via button click with animation', async ({ page }) => {
      const items = page.locator('.cs-accordion');
      expect(await items.count()).toBeGreaterThanOrEqual(3);

      await expect(items.nth(0).locator('button')).toHaveAttribute('aria-expanded', 'true');
      const item = items.nth(1);
      const trigger = item.locator('button');
      const wrapper = item.locator('.cs-accordion__content-wrapper');
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'true');
      await expect(wrapper).toHaveCSS('overflow', 'visible');
      await expect(wrapper).not.toHaveAttribute('hidden');
      await trigger.click();
      await expect(trigger).toHaveAttribute('aria-expanded', 'false');
      await expect(wrapper).toHaveCSS('height', '0px');
      await expect(wrapper).toHaveAttribute('hidden', 'until-found');
    });

    for (const kind of ['accordion', 'collapsible']) {
      test(`${kind} supports dynamic content, escaping overlays, and closed focus isolation`, async ({ page }) => {
        const item = page.locator(`.cs-${kind}`).first();
        const wrapper = item.locator(`.cs-${kind}__content-wrapper`);
        const content = wrapper.locator(':scope > div');
        const trigger = item.locator(kind === 'accordion' ? '.cs-accordion__summary' : '.cs-collapsible__trigger');
        if (await wrapper.getAttribute('hidden') !== null) await trigger.click();
        await expect(wrapper).toHaveCSS('overflow', 'visible');

        await content.evaluate((element) => {
          const box = document.createElement('div');
          box.style.cssText = 'height: 640px; position: relative';
          const button = document.createElement('button');
          button.textContent = 'Dynamic overlay';
          button.dataset.testid = 'dynamic-overlay';
          button.style.cssText = 'position: absolute; top: 100%; left: 0; height: 80px; width: 150px; z-index: 9999; background: red';
          box.append(button);
          element.append(box);
        });
        expect(await wrapper.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(640);
        const overlay = item.getByTestId('dynamic-overlay');
        await overlay.scrollIntoViewIfNeeded();
        expect(await overlay.evaluate((element) => {
          const rect = element.getBoundingClientRect();
          return document.elementFromPoint(rect.left + 10, rect.top + 10) === element;
        })).toBe(true);
        await overlay.focus();
        await expect(overlay).toBeFocused();
        await trigger.click();
        await expect(wrapper).toHaveCSS('height', '0px');
        await overlay.evaluate((element) => element.focus());
        await expect(overlay).not.toBeFocused();
        await trigger.click();
        await expect(wrapper).toHaveCSS('overflow', 'visible');
        expect(await wrapper.evaluate((element) => element.getBoundingClientRect().height)).toBeGreaterThanOrEqual(640);
      });
    }

    test('accordion settles immediately when reduced motion is requested', async ({ page }) => {
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const item = page.locator('.cs-accordion').nth(1);
      await item.locator('button').click();
      const wrapper = item.locator('.cs-accordion__content-wrapper');
      await expect(wrapper).toHaveCSS('overflow', 'visible');
      expect(await wrapper.evaluate((element) => element.getAnimations().length)).toBe(0);
    });

    test('tabs switch panels on click with sliding indicator', async ({ page }) => {
      await expect(page.locator('.cs-tabs__panel:has-text("Account settings")')).toBeVisible();

      const indicator = page.locator('.cs-tabs__indicator').first();
      await expect(indicator).toBeAttached();
      const initialLeft = await indicator.evaluate((el) => el.style.left);

      await page.locator('[role="tab"]:has-text("Password")').click();

      await expect(page.locator('.cs-tabs__panel:has-text("Password settings")')).toBeVisible();

      const newLeft = await indicator.evaluate((el) => el.style.left);
      expect(newLeft).not.toBe(initialLeft);
    });

    test('tabs underline variant and vertical orientation render', async ({ page }) => {
      const underlineTabs = page.locator('.cs-tabs').nth(1);
      await expect(underlineTabs.locator('[role="tab"]:has-text("Overview")')).toBeVisible();

      const verticalTabs = page.locator('.cs-tabs').nth(2);
      await expect(verticalTabs.locator('[role="tablist"]')).toHaveAttribute('aria-orientation', 'vertical');

      expect(await verticalTabs.locator('.cs-tabs__icon svg').count()).toBeGreaterThanOrEqual(4);
      expect(await page.locator('.cs-tabs').first().locator('.cs-tabs__icon svg').count()).toBeGreaterThanOrEqual(1);

      await verticalTabs.locator('[role="tab"]:has-text("Security")').click();
      await expect(page.locator('.cs-tabs__panel:has-text("Security settings")')).toBeVisible();
    });

    test('popover opens via native popovertarget button', async ({ page }) => {
      const trigger = page.locator('button[popovertarget]:has-text("Open popover")');
      await expect(trigger).toBeVisible();

      await trigger.click();
      await expect(page.locator('[popover] :text("Popover title")')).toBeVisible({ timeout: 5000 });
    });

    test('toast appears when triggered and auto-dismisses', async ({ page }) => {
      await page.locator('button:has-text("Toast: Success")').click();

      await expect(page.locator('.cs-toast:has-text("Saved successfully!")')).toBeVisible();

      await expect(page.locator('.cs-toast:has-text("Saved successfully!")')).toBeHidden({ timeout: 6000 });
    });

    test('toggle group slides indicator between items', async ({ page }) => {
      const group = page.locator('.cs-toggle-group').first();
      await expect(group).toBeVisible();
      const indicator = group.locator('.cs-toggle-group__indicator');
      await expect(indicator).toBeAttached();
      const initialLeft = await indicator.evaluate((el) => el.style.left);

      await group.locator('button:has-text("Center")').click();
      await expect.poll(async () => {
        return await indicator.evaluate((el) => el.style.left);
      }, { timeout: 5000 }).not.toBe(initialLeft);
    });

    test('dropdown menu opens and lists items via native popover', async ({ page }) => {
      const trigger = page.locator('button[popovertarget]:has-text("Dropdown")');
      await trigger.click();

      await expect(page.locator('[popover] button:has-text("Profile")')).toBeVisible({ timeout: 5000 });
      await expect(page.locator('[popover] button:has-text("Settings")')).toBeVisible();

      await page.locator('[popover] button:has-text("Settings")').click();
      await expect(page.locator('[popover] button:has-text("Settings")')).toBeHidden({ timeout: 5000 });
    });

    test('sheet opens from the right edge and closes', async ({ page }) => {
      await page.locator('button:has-text("Open Sheet")').click();

      const sheet = page.locator('dialog.cs-sheet').filter({ hasText: 'Sheet Panel' });
      await expect(sheet).toHaveAttribute('open', '', { timeout: 5000 });
      await expect(sheet.locator('h3:has-text("Sheet Panel")')).toBeVisible();

      await sheet.locator('button:has-text("Close")').click();
      await expect(sheet).not.toHaveAttribute('open', '', { timeout: 5000 });
    });

    test('calendar renders a month grid and supports date selection', async ({ page }) => {
      const calendar = page.locator('#demo-calendar');
      await expect(calendar).toBeVisible();
      await expect(calendar.getByRole('columnheader')).toHaveCount(7);
      const day = calendar.locator('.cs-calendar__day[data-date$="-15"]');
      const selectedDate = await day.getAttribute('data-date');
      expect(selectedDate).toMatch(/^\d{4}-\d{2}-15$/);
      await day.click();
      await expect(day.locator('..')).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByText(`Selected: ${selectedDate}`, { exact: true })).toBeVisible();
    });

    test('date-picker popover opens on trigger click', async ({ page }) => {
      await page.locator('.cs-datepicker__trigger').click();
      // Playwright reports a popover in the top layer as hidden.
      await expect.poll(async () => {
        return await page.evaluate(() => {
          const el = document.querySelector('.cs-datepicker__panel') as HTMLElement | null;
          return el ? el.matches(':popover-open') : false;
        });
      }).toBe(true);
    });

    test('context menu opens on right-click', async ({ page }) => {
      await page.locator('.cs-context-menu').hover();
      await page.locator('.cs-context-menu').evaluate((el: HTMLElement) => {
        el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 100, clientY: 100 }));
      });
      await expect.poll(async () => {
        return await page.evaluate(() => {
          const el = document.querySelector('.cs-context-menu__panel') as HTMLElement | null;
          return el ? el.matches(':popover-open') : false;
        });
      }).toBe(true);
      const hasCopy = await page.evaluate(() => {
        return !!document.querySelector('.cs-context-menu__item');
      });
      expect(hasCopy).toBe(true);
    });

    test('input-otp renders the configured number of boxes', async ({ page }) => {
      const boxes = page.locator('.cs-input-otp__box');
      await expect(boxes).toHaveCount(6);
      const input = page.locator('.cs-input-otp__input');
      await input.click();
      await expect(input).toBeFocused();
      await page.keyboard.type('4');
      await expect(input).toHaveValue('4');
      await expect(boxes.first()).toHaveText('4');
      await expect(page.locator('code.text-xs')).toContainText(/^4/, { timeout: 5000 });
    });

    test('drawer opens via button and renders the title header', async ({ page }) => {
      await page.locator('button:has-text("Open Drawer")').click();
      await expect(page.locator('dialog.cs-drawer')).toHaveAttribute('open', '', { timeout: 5000 });
      await expect(page.locator('.cs-drawer__header:has-text("Settings")')).toBeVisible();

      const panelBox = await page.locator('.cs-drawer__panel').boundingBox();
      expect(panelBox).toBeTruthy();
      expect(panelBox!.x).toBeGreaterThan(100);

      await page.locator('.cs-drawer__close').click();
      await expect(page.locator('dialog.cs-drawer')).not.toHaveAttribute('open', '', { timeout: 5000 });
    });

    test('sidebar renders nav items and collapses to icon rail', async ({ page }) => {
      const sidebar = page.locator('main .cs-sidebar');
      await expect(sidebar).toBeVisible();
      expect(await sidebar.locator('.cs-sidebar__link').count()).toBeGreaterThanOrEqual(3);
      await sidebar.locator('.cs-sidebar__toggle').click();
      await expect(sidebar).toHaveClass(/cs-sidebar--collapsed/);
    });

    test('sidebar footer collapses to avatar-only in icon-rail mode', async ({ page }) => {
      const sidebar = page.locator('main .cs-sidebar');
      const footer = sidebar.locator('.cs-sidebar__footer');
      await expect(footer).toBeVisible();
      const nameInTrigger = footer.locator(
        '.cs-dropdown-menu__trigger span.text-sm.font-medium'
      );
      await expect(nameInTrigger).toBeVisible();
      await expect(nameInTrigger).toHaveText('Tan Nguyen');
      await sidebar.locator('.cs-sidebar__toggle').click();
      await expect(sidebar).toHaveClass(/cs-sidebar--collapsed/);
      await expect(footer).toHaveClass(/is-collapsed/);
      await expect(footer.locator('.cs-avatar').first()).toBeVisible();
      await expect(nameInTrigger).toBeHidden();
    });

    test('sidebar footer user menu opens a dropdown with identity + actions', async ({ page }) => {
      const trigger = page.locator('.cs-sidebar__footer .cs-dropdown-menu__trigger');
      await expect(trigger).toBeVisible();
      const popoverId = await trigger.getAttribute('popovertarget');
      expect(popoverId).toBeTruthy();
      await trigger.click();
      await expect.poll(async () => {
        return await page.evaluate((id) => {
          const el = document.getElementById(id!) as HTMLElement | null;
          return el ? el.matches(':popover-open') : false;
        }, popoverId);
      }, { timeout: 10000 }).toBe(true);
      const popoverContent = page.locator(`#${popoverId}`);
      await expect(popoverContent.locator('text=Tan Nguyen').first()).toBeAttached();
      await expect(popoverContent.locator('button:has-text("Upgrade to Pro")')).toBeAttached();
      await expect(popoverContent.locator('button:has-text("Log out")')).toBeAttached();
    });

    test('chat components render bubbles, messages, marker, and attachments', async ({ page }) => {
      await expect(page.locator('.cs-marker__label:has-text("Today")')).toBeAttached();
      expect(await page.locator('.cs-bubble--sent').count()).toBeGreaterThanOrEqual(2);
      expect(await page.locator('.cs-bubble--received').count()).toBeGreaterThanOrEqual(2);
      expect(await page.locator('.cs-bubble__reactions').count()).toBeGreaterThanOrEqual(2);
      await expect(page.locator('.cs-message__meta:has-text("Alice")')).toHaveCount(3);
      await expect(page.locator('.cs-attachment__info:has-text("design-system.fig")')).toBeAttached();
      const transcript = page.getByRole('region', { name: 'Example conversation' });
      await expect(transcript).toHaveAttribute('id', 'demo-messages-viewport');
      await transcript.focus();
      await page.keyboard.press('Home');
      await expect.poll(() => transcript.evaluate(element => element.scrollTop)).toBeLessThan(1);
      const latest = page.getByRole('button', { name: 'Scroll to latest messages' });
      await expect(latest).toBeVisible();
      await latest.focus();
      await page.keyboard.press('Enter');
      await expect.poll(() => transcript.evaluate(element => element.scrollHeight - element.clientHeight - element.scrollTop)).toBeLessThan(1);
      await expect(transcript).toBeFocused();
    });

    test('password input has show/hide toggle that changes input type', async ({ page }) => {
      const field = page.locator('.cs-password-input__field');
      await expect(field).toBeVisible();
      await expect(field).toHaveAttribute('type', 'password');
      await page.locator('.cs-password-input__toggle').click();
      await expect(field).toHaveAttribute('type', 'text');
      await page.locator('.cs-password-input__toggle').click();
      await expect(field).toHaveAttribute('type', 'password');
    });

    test('multi-select renders selected tags and allows adding new ones', async ({ page }) => {
      const tags = page.locator('.cs-multiselect__tag');
      expect(await tags.count()).toBeGreaterThanOrEqual(2);
      const input = page.locator('.cs-multiselect__input');
      await input.click();
      await page.keyboard.type('GraphQL');
      await page.keyboard.press('Enter');
      await expect(page.locator('.cs-multiselect__tag').filter({ hasText: 'GraphQL' })).toBeVisible({ timeout: 10000 });
      expect(await tags.count()).toBeGreaterThanOrEqual(3);
    });
});
