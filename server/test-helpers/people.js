/** Invented people for route tests. */
import { Profile } from '../models/Profile.js';

export const url = (slug) => `https://www.linkedin.com/in/${slug}`;
export const person = (slug, extra = {}) => ({
  profileUrl: url(slug),
  name: `Test ${slug}`,
  company: 'TestCo',
  ...extra,
});
export const seed = (slug, status, extra = {}) => Profile.create({ ...person(slug), status, ...extra });
export const slugsOf = (people) => people.map(({ profileUrl }) => profileUrl.split('/in/')[1]);
