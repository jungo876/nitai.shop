/** A small script that runs while the page is being read, before it is first shown (full page loads only). */
export function InlineScript({ html }: { html: string }) {
  return (
    <script
      // On the server a real script; in the browser inert, since React never runs scripts it inserts.
      type={typeof window === "undefined" ? "text/javascript" : "text/plain"}
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}
