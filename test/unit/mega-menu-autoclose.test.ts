import test from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  MENU_HOVER_CLOSE_DELAY_MS,
  isTargetWithin,
  shouldScheduleHoverClose,
  shouldCloseOnOutsidePointerDown,
  shouldCloseOnFocusIn,
  createHoverCloseController,
  type ContainsTarget,
} from '../../src/app/components/user/menuAutoClose.ts';
import { MegaMenu } from '../../src/app/components/user/MegaMenu.tsx';
import { Navbar } from '../../src/app/components/user/Navbar.tsx';

// Provide React global for tsx's classic JSX transform when rendering TSX components directly
(globalThis as Record<string, unknown>).React = React;

function createContainer(members: ReadonlyArray<object>): ContainsTarget {
  const set = new Set<unknown>(members);
  return {
    contains(node: unknown) {
      return set.has(node);
    },
  };
}

function createFakeTimers() {
  let nextId = 1;
  const scheduled = new Map<number, { fn: () => void; delay: number }>();

  return {
    setTimeout: ((fn: () => void, delay?: number) => {
      const id = nextId++;
      scheduled.set(id, { fn, delay: delay ?? 0 });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as typeof setTimeout,
    clearTimeout: ((id?: ReturnType<typeof setTimeout>) => {
      scheduled.delete(id as unknown as number);
    }) as typeof clearTimeout,
    get size() {
      return scheduled.size;
    },
    getDelays() {
      return Array.from(scheduled.values()).map((entry) => entry.delay);
    },
    flushAll() {
      const entries = Array.from(scheduled.entries());
      scheduled.clear();
      for (const [, entry] of entries) {
        entry.fn();
      }
    },
  };
}

test('isTargetWithin checks membership safely across containers and nullish inputs', () => {
  const inside = { id: 'inside' };
  const outside = { id: 'outside' };
  const boxA = createContainer([inside]);

  assert.equal(isTargetWithin(inside, [null, boxA, undefined]), true);
  assert.equal(isTargetWithin(outside, [null, boxA, undefined]), false);
  assert.equal(isTargetWithin(null, [boxA]), false);
  assert.equal(isTargetWithin(undefined, [boxA]), false);
});

test('shouldScheduleHoverClose only triggers for mouse pointers leaving all safe containers', () => {
  const topBarNode = { id: 'topbar-link' };
  const menuNode = { id: 'menu-link' };
  const pageNode = { id: 'page-content' };
  const topBar = createContainer([topBarNode]);
  const menu = createContainer([menuNode]);

  // Moving between TopBar and MegaMenu with mouse must NOT schedule close
  assert.equal(shouldScheduleHoverClose('mouse', menuNode, [topBar, menu]), false);
  assert.equal(shouldScheduleHoverClose('mouse', topBarNode, [topBar, menu]), false);

  // Moving out of both containers (to page content or null / viewport exit) schedules close
  assert.equal(shouldScheduleHoverClose('mouse', pageNode, [topBar, menu]), true);
  assert.equal(shouldScheduleHoverClose('mouse', null, [topBar, menu]), true);

  // Touch and pen pointers must NEVER schedule hover-leave close
  assert.equal(shouldScheduleHoverClose('touch', pageNode, [topBar, menu]), false);
  assert.equal(shouldScheduleHoverClose('touch', null, [topBar, menu]), false);
  assert.equal(shouldScheduleHoverClose('pen', pageNode, [topBar, menu]), false);
  assert.equal(shouldScheduleHoverClose(undefined, pageNode, [topBar, menu]), false);
});

test('shouldCloseOnOutsidePointerDown avoids toggle double-firing and backdrop click-through', () => {
  const menuLink = { id: 'menu-link' };
  const toggleBtn = { id: 'toggle-btn' };
  const backdropNode = { id: 'backdrop' };
  const topBarLogo = { id: 'topbar-logo' };
  const pageContent = { id: 'page-content' };

  const refs = {
    menu: createContainer([menuLink]),
    toggleButton: createContainer([toggleBtn]),
    backdrop: createContainer([backdropNode]),
  };

  assert.equal(shouldCloseOnOutsidePointerDown(menuLink, refs), false);
  assert.equal(shouldCloseOnOutsidePointerDown(toggleBtn, refs), false);
  assert.equal(shouldCloseOnOutsidePointerDown(backdropNode, refs), false);
  assert.equal(shouldCloseOnOutsidePointerDown(null, refs), false);

  // Clicking outside (e.g., TopBar logo/empty space or page outside backdrop) closes immediately
  assert.equal(shouldCloseOnOutsidePointerDown(topBarLogo, refs), true);
  assert.equal(shouldCloseOnOutsidePointerDown(pageContent, refs), true);
});

test('shouldCloseOnFocusIn closes only when focus leaves both TopBar and MegaMenu', () => {
  const topBarNode = { id: 'topbar-btn' };
  const menuNode = { id: 'menu-link' };
  const navbarNode = { id: 'navbar-link' };
  const safeContainers = [createContainer([topBarNode]), createContainer([menuNode])];

  assert.equal(shouldCloseOnFocusIn(topBarNode, safeContainers), false);
  assert.equal(shouldCloseOnFocusIn(menuNode, safeContainers), false);
  assert.equal(shouldCloseOnFocusIn(null, safeContainers), false);
  assert.equal(shouldCloseOnFocusIn(navbarNode, safeContainers), true);
});

test('createHoverCloseController schedules, debounces, cancels, and fires onClose accurately', () => {
  const fakeTimers = createFakeTimers();
  let closeCount = 0;
  const controller = createHoverCloseController(
    () => {
      closeCount += 1;
    },
    MENU_HOVER_CLOSE_DELAY_MS,
    fakeTimers,
  );

  assert.equal(controller.isPending(), false);

  // Schedule and cancel before expiry -> should not close
  controller.schedule();
  assert.equal(controller.isPending(), true);
  assert.deepEqual(fakeTimers.getDelays(), [MENU_HOVER_CLOSE_DELAY_MS]);
  controller.cancel();
  assert.equal(controller.isPending(), false);
  assert.equal(fakeTimers.size, 0);
  fakeTimers.flushAll();
  assert.equal(closeCount, 0);

  // Scheduling twice replaces prior timer so onClose fires only once
  controller.schedule();
  controller.schedule();
  assert.equal(fakeTimers.size, 1);
  assert.equal(controller.isPending(), true);
  fakeTimers.flushAll();
  assert.equal(closeCount, 1);
  assert.equal(controller.isPending(), false);
});

test('MegaMenu renders nothing when closed and renders backdrop, ARIA landmarks, and links when open', () => {
  const closedHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(MegaMenu, { isOpen: false, onClose: () => {} }),
    ),
  );
  assert.equal(closedHtml, '');

  const openHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(MegaMenu, { isOpen: true, onClose: () => {} }),
    ),
  );
  assert.match(openHtml, /data-testid="mega-menu-backdrop"/);
  assert.match(openHtml, /data-testid="mega-menu"/);
  assert.match(openHtml, /id="mega-menu"/);
  assert.match(openHtml, /role="region"/);
  assert.match(openHtml, /href="\/directory"/);
  assert.match(openHtml, /href="\/events"/);
  assert.match(openHtml, /href="\/hall-of-fame"/);
  assert.match(openHtml, /href="\/donate"/);
  assert.match(openHtml, /href="https:\/\/usjr\.edu\.ph\/"/);
});

test('Navbar renders navigation links cleanly with optional onNavigate callback', () => {
  const navHtml = renderToStaticMarkup(
    React.createElement(
      MemoryRouter,
      null,
      React.createElement(Navbar, { onNavigate: () => {} }),
    ),
  );
  assert.match(navHtml, /<nav /);
  assert.match(navHtml, /href="\/hall-of-fame"/);
  assert.match(navHtml, /href="\/donate"/);
});
