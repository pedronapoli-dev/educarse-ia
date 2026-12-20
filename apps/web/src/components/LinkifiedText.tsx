import type { ReactNode } from 'react'

const URL_PATTERN = /https?:\/\/[^\s<>]+/g
const TRAILING_PUNCTUATION = /[.,;:!?)\]}"'”’»]+$/

const isHttpUrl = (candidate: string): boolean => {
  try {
    const { protocol } = new URL(candidate)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

// Só http(s) vira link; o restante do texto continua texto puro (sem HTML injetado).
export const LinkifiedText = ({ text }: { text: string }) => {
  const nodes: ReactNode[] = []
  let cursor = 0

  for (const match of text.matchAll(URL_PATTERN)) {
    const url = match[0].replace(TRAILING_PUNCTUATION, '')
    if (!isHttpUrl(url)) continue

    const start = match.index
    if (start > cursor) nodes.push(text.slice(cursor, start))
    nodes.push(
      <a
        key={start}
        href={url}
        target="_blank"
        rel="noopener noreferrer"
        className="font-medium text-primary underline underline-offset-2 break-all hover:text-primary-hover"
      >
        {url}
      </a>,
    )
    cursor = start + url.length
  }

  if (cursor < text.length) nodes.push(text.slice(cursor))
  return <>{nodes}</>
}
