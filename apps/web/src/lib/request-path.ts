/**
 * Request header in which proxy.ts tells the guards the path of the page, with its query: a layout
 * is not given it. proxy.ts overwrites whatever the browser sent.
 */
export const REQUEST_PATH_HEADER = 'x-tr-path';
