export const PAGE_GROUPS = [
  {
    title: 'New people',
    pages: [
      { path: '/search', name: 'Search' },
      { path: '/review', name: 'Review' },
      { path: '/activity', name: 'Activity' },
    ],
  },
  {
    title: 'People so far',
    pages: [
      { path: '/connections', name: 'Connections' },
      { path: '/history', name: 'History' },
    ],
  },
  { title: 'Help', pages: [{ path: '/guide', name: 'Guide' }] },
];
export const PAGES = PAGE_GROUPS.flatMap(({ pages }) => pages);
