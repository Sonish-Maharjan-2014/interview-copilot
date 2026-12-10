import DOMPurify from "dompurify";
import { marked } from "marked";
import { useMemo } from "react";

interface Props {
  text: string;
  className?: string;
}

/** Renders model-produced Markdown safely. */
export function Markdown({ text, className = "" }: Props) {
  const html = useMemo(() => DOMPurify.sanitize(marked.parse(text, { async: false })), [text]);
  return <div className={"markdown " + className} dangerouslySetInnerHTML={{ __html: html }} />;
}
