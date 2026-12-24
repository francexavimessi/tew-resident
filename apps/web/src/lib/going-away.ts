let isGoing = false;

/** The site itself leaves the page (navigate.ts): nobody has to be asked. */
export function goAway(): void {
  isGoing = true;
}

export const isGoingAway = () => isGoing;
