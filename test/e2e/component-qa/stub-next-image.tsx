/* Plain image for synthetic QA components only. */
export default function Image({ src, alt, width, height, className }: { src: string; alt: string; width?: number; height?: number; className?: string; unoptimized?: boolean }) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={src} alt={alt} width={width} height={height} className={className} />;
}
