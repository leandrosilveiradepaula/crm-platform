import React from 'react';

/** Only the local component fixture replaces Next navigation. */
export default function Link({ href, children, prefetch: _prefetch, ...props }: React.PropsWithChildren<React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string; prefetch?: boolean }>) {
    void _prefetch;
    return <a href={href} {...props}>{children}</a>;
}
