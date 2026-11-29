// Test helper (not a test): a small HTML parser that builds the tree `toAtlas` reads (the DOM subset it documents),
// so the converters run in plain Node. It handles what Foundry stores: quoted attributes, void elements, the
// five character references. The module itself parses with the browser's parser (`parseHtmlWithBrowser`).

const VOID = new Set(["br", "hr", "img", "meta", "input", "link", "wbr", "source", "col"]);
const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " " };

const decode = text => text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name) => {
  if (name[0] === "#") return String.fromCodePoint(name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number.parseInt(name.slice(1), 10));
  return ENTITIES[name.toLowerCase()] ?? whole;
});

function element(name, attributes) {
  return {
    nodeType: 1,
    nodeName: name.toUpperCase(),
    childNodes: [],
    getAttribute: key => (Object.hasOwn(attributes, key) ? attributes[key] : null),
    hasAttribute: key => Object.hasOwn(attributes, key)
  };
}

/** The tree of an HTML fragment: a container whose children are the fragment's top-level nodes. */
export function parseTree(html) {
  const root = element("body", {});
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const tag = /<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>/y;
  let i = 0;
  let text = "";
  const flush = () => {
    if (text) top().childNodes.push({ nodeType: 3, nodeValue: decode(text), textContent: decode(text) });
    text = "";
  };
  while (i < html.length) {
    if (html[i] === "<") {
      tag.lastIndex = i;
      const match = tag.exec(html);
      if (match) {
        flush();
        const [whole, closing, name, rest] = match;
        const lower = name.toLowerCase();
        if (closing) {
          for (let k = stack.length - 1; k > 0; k--) {
            if (stack[k].nodeName.toLowerCase() === lower) { stack.length = k; break; }
          }
        } else {
          const attributes = {};
          for (const a of rest.matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) {
            attributes[a[1].toLowerCase()] = decode(a[2] ?? a[3] ?? a[4] ?? "");
          }
          const node = element(lower, attributes);
          top().childNodes.push(node);
          if (!VOID.has(lower) && !match[4]) stack.push(node);
        }
        i += whole.length;
        continue;
      }
    }
    text += html[i++];
  }
  flush();
  return root;
}
