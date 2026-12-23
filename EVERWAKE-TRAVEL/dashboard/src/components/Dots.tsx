import { Fragment, type ReactNode } from 'react';
/** facts on one line, "a · b · c": each keeps its own reading order, and a line breaks between them, never inside a booking number */
export const Dots = ({ of }: { of: ReactNode[] }) => <>{of.filter(Boolean).map((x, i) => <Fragment key={i}>{i > 0 && ' · '}<bdi className="inline-block max-w-full">{x}</bdi></Fragment>)}</>;
