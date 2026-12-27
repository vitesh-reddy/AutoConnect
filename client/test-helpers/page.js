import './dom.js'; // Must stay above Testing Library, which looks for a page when it loads.
import { act, fireEvent, screen, within } from '@testing-library/react';

export const button = (name, inside = screen) => inside.getByRole('button', { name });
export const click = (name, inside = screen) => act(async () => fireEvent.click(button(name, inside)));

/** Like a click in a browser, which also moves the focus to the button. */
export const press = (element, options) =>
  act(async () => {
    element.focus();
    fireEvent.click(element, options);
  });

export const pageTitle = () => screen.getByRole('heading', { level: 1 });
export const decisionGroup = (name) => within(screen.getByRole('group', { name: `Decision for ${name}` }));
export const decide = (name, decision) => click(decision, decisionGroup(name));

/** The names on the Review page, in order. */
export const inReview = () =>
  within(screen.getByRole('list', { name: 'People to review' }))
    .getAllByRole('listitem')
    .map((row) => within(row).getByRole('link').textContent);

/** The browser asks before closing the page only while there is something to lose. */
export const warnsOnClose = () => !window.dispatchEvent(new window.Event('beforeunload', { cancelable: true }));

/** The text without line breaks and double spaces. */
export const flatText = (element) => element.textContent.replace(/\s+/g, ' ').trim();

/** An answer that a test gives later. */
export function deferred() {
  let resolve;
  const promise = new Promise((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
