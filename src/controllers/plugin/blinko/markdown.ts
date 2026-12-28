import {fromMarkdown} from "mdast-util-from-markdown";

type MarkdownNode = ReturnType<typeof fromMarkdown>["children"][number];

interface Token {
    kind: "tag" | "url" | "destination" | "document" | "reference" | "embed" | "closeFence";
    start: number;
    end: number;
    value: string;
    link?: {start: number; end: number; label: string};
    image?: {start: number; end: number; alt: string};
}

// Only text nodes are scanned. Consume escapes, math and complete bare URLs
// before looking for tags, so fragments and protected text are left intact.
const inline = new RegExp([
    /\\(?:!\[\[|[\\#(!\[])/.source,
    /\$\$[\s\S]+?\$\$|\$[^\n$]+\$/.source,
    /(?<bang>!?)\[\[(?:notes?\/)?(?<id>\d+)\]\]/.source,
    /\(\((?<document>[^()\n]+)\)\)/.source,
    /(?<url>https?:\/\/[^\s<>"\x60]+)/.source,
    /(?:^|\s)#(?<tag>[^\s#\x60]+)(?<closed>#?)/.source
].join("|"), "giu");

function* textTokens(text: string, offset: number): Generator<Token> {
    for (const match of text.matchAll(inline)) {
        const raw = match[0];
        const {bang, id, document, url, tag, closed} = match.groups;
        const start = offset + match.index;
        const end = start + raw.length;
        if (tag) {
            const value = closed ? tag : tag.replace(/[。！？，、：；.,;!?]+$/, "");
            if (!value) continue;
            const hash = start + raw.indexOf("#");
            yield {kind: "tag", value, start: hash, end: hash + 1 + value.length + closed.length};
        } else if (url) {
            let value = url.replace(/[。！？，、：；.,;!?]+$/, "");
            if (value.endsWith(")") && value.split(")").length > value.split("(").length) {
                value = value.slice(0, -1);
            }
            yield {kind: "url", value, start, end: start + value.length};
        } else if (id) {
            yield {kind: bang ? "embed" : "reference", value: id, start, end};
        } else if (document?.trim() && !/^\d{14}-[a-z0-9]{7}(?:\s|$)/.test(document)) {
            yield {kind: "document", value: document.trim(), start, end};
        }
    }
}

// Only inspect real media tags in raw HTML. Consume complete quoted attributes
// so an example such as alt='src="..."' is never treated as a URL.
function* mediaSources(html: string, offset: number): Generator<Token> {
    const tags = /<!--[\s\S]*?-->|<(script|style|pre|code)\b[^>]*>[\s\S]*?<\/\1\s*>|<([a-z][\w:-]*)(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi;
    const attributes = /\s+([^\s"'<>/=]+)\s*=\s*("[^"]*"|'[^']*'|[^\s"'=<>\x60]+)/g;
    for (const tag of html.matchAll(tags)) {
        if (!/^(img|audio|video|source)$/i.test(tag[2])) continue;
        for (const attr of tag[0].matchAll(attributes)) {
            if (!/^(src|data-src|poster)$/i.test(attr[1])) continue;
            const quoted = /^["']/.test(attr[2]);
            const source = quoted ? attr[2].slice(1, -1) : attr[2];
            const start = offset + tag.index + attr.index + attr[0].length - attr[2].length + Number(quoted);
            yield {kind: "destination", start, end: start + source.length, value: source.replace(/&amp;/gi, "&")};
        }
    }
}

// Images and definitions only carry a decoded label. Scan the raw source to
// account for escaped closing brackets and links nested in the alt text.
function labelEnd(raw: string): number {
    let depth = 1;
    for (let index = raw.indexOf("[") + 1; index < raw.length; index++) {
        if (raw[index] === "\\") index++;
        else if (raw[index] === "[") depth++;
        else if (raw[index] === "]" && --depth === 0) return index;
    }
    return -1;
}

// Use source offsets instead of serializing the tree. This preserves formatting,
// reference-style links, code fences and intentional whitespace.
function* walk(markdown: string, node: MarkdownNode): Generator<Token> {
    // The parser strips an initial byte-order mark before calculating offsets.
    const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
    const start = node.position.start.offset + bom;
    const end = node.position.end.offset + bom;
    if (node.type === "text") {
        yield* textTokens(markdown.slice(start, end), start);
        return;
    }
    if (node.type === "html") {
        yield* mediaSources(markdown.slice(start, end), start);
        return;
    }
    if (node.type === "image" || node.type === "link" || node.type === "definition") {
        const raw = markdown.slice(start, end);
        if (node.type === "link" && raw.startsWith("<")) {
            yield {kind: "destination", start, end, value: node.url, link: {start, end, label: node.url}};
            return;
        }
        const children = node.type === "link" ? node.children : [];
        for (const child of children) {
            if (child.type === "image" || child.type === "html") yield* walk(markdown, child);
        }
        const opener = children.length
            ? children[children.length - 1].position.end.offset + bom - start : labelEnd(raw);
        if (opener < 0 || !raw.startsWith(node.type === "definition" ? "]:" : "](", opener)) return;
        const prefix = raw.slice(opener + 2).match(/^\s*<?/)[0];
        const first = start + opener + 2 + prefix.length;
        const link = node.type === "link" && children.every(child => child.type === "text")
            ? {start, end, label: raw.slice(1, opener)} : undefined;
        const image = node.type === "image" ? {start, end, alt: node.alt} : undefined;
        // The parsed URL can contain decoded entities or escaped parentheses.
        // Find the closing separator in the original token, not the decoded URL.
        const rest = markdown.slice(first, end);
        let last: number;
        if (prefix.endsWith("<")) {
            last = rest.indexOf(">");
        } else {
            const space = rest.search(/\s/);
            last = space >= 0 ? space : rest.length - (node.type === "definition" ? 0 : 1);
        }
        if (last > 0) yield {kind: "destination", start: first, end: first + last, value: node.url, link, image};
        return;
    }
    if ("children" in node && node.type !== "linkReference") {
        for (const child of node.children) yield* walk(markdown, child);
    }
}

export function* markdownTokens(markdown: string): Generator<Token> {
    if (!/[#\[:(<]|\x60{3,}|~{3,}/.test(markdown)) return;
    const {children} = fromMarkdown(markdown);
    for (const node of children) yield* walk(markdown, node);

    // At EOF CommonMark closes a top-level code fence implicitly. Make that
    // boundary explicit before appending attachments, references or SiYuan IAL.
    const last = children[children.length - 1];
    if (last?.type !== "code") return;
    const bom = markdown.startsWith("\uFEFF") ? 1 : 0;
    const raw = markdown.slice(last.position.start.offset + bom, last.position.end.offset + bom);
    const fence = raw.match(/^(\x60{3,}|~{3,})/)?.[1];
    if (!fence || /[\r\n] {0,3}(\x60{3,}|~{3,})[ \t]*$/.exec(raw)?.[1].startsWith(fence)) return;
    const value = /[\r\n]$/.test(markdown) ? fence : "\n" + fence;
    yield {kind: "closeFence", value, start: markdown.length, end: markdown.length};
}

export function getInlineTags(markdown: string): string[] {
    const tags = new Set<string>();
    for (const token of markdownTokens(markdown)) {
        if (token.kind === "tag") tags.add(token.value);
    }
    return [...tags];
}

// A block can start inside a list item or quote. Never edit a code sample,
// including indented blocks and inline code that spans multiple lines.
function replaceBlockMarkers(markdown: string, pattern: RegExp, replace: (value: string) => string): string {
    const prefix = /^([ \t]*(?:>[ \t]*|(?:[-+*]|\d{1,9}[.)])[ \t]+)*)/;
    const marker = new RegExp(prefix.source + "(" + pattern.source + ")", "gm");
    const bom = markdown.startsWith("\uFEFF") ? "\uFEFF" : "";
    const source = markdown.slice(bom.length);
    if (source.search(marker) < 0) return markdown;

    const code: MarkdownNode["position"][] = [];
    function recordCode(node: MarkdownNode) {
        if (node.type === "code" || node.type === "inlineCode") code.push(node.position);
        else if ("children" in node) node.children.forEach(recordCode);
    }
    fromMarkdown(source).children.forEach(recordCode);

    let index = 0;
    return bom + source.replace(marker, (raw, prefix: string, value: string, start: number) => {
        const offset = start + prefix.length;
        while (index < code.length && code[index].end.offset <= offset) index++;
        if (index < code.length && code[index].start.offset <= offset) return raw;
        return prefix + replace(value);
    });
}

export function escapeStructuralMarkers(markdown: string): string {
    return replaceBlockMarkers(markdown, /\{\{\{|\}\}\}|\{:/, value => "\\" + value);
}

export function normalizeSnapshot(markdown: string): string {
    // Read complete quoted attributes, so a timestamp inside another value or
    // elsewhere in the user's prose still participates in conflict detection.
    const ial = /\{:(?:[^"{}\r\n]|"(?:\\.|[^"\\\r\n])*")*\}/;
    const attribute = /[ \t]+([\w:.-]+)="(?:\\.|[^"\\\r\n])*"/g;
    return replaceBlockMarkers(markdown, ial, value => {
        if (!/[ \t]+(?:id|custom-blinko-id)="/.test(value)) return value;
        return value.replace(attribute, (raw, name: string) =>
            /^(?:updated|custom-blinko-(?:snapshot|title|root))$/.test(name) ? "" : raw);
    });
}
