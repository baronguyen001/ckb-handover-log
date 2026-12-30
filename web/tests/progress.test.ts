import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showProgress, hideProgress, STEPS } from '../src/progress.ts';

type Node = {
  className: string;
  textContent: string;
  children: Node[];
  href?: string;
  setAttribute: () => void;
  append: (node: Node) => void;
  remove: () => void;
};
function node(parent?: () => Node): Node {
  const self: Node = {
    className: '',
    textContent: '',
    children: [],
    setAttribute: () => {},
    append: (child) => {
      child.remove = () => void self.children.splice(self.children.indexOf(child), 1);
      self.children.push(child);
    },
    remove: () => void parent,
  };
  return self;
}
const all = (root: Node): Node[] => [root, ...root.children.flatMap(all)];

test('the waiting card marks the current step, links the transaction and leaves nothing behind', () => {
  const body = node();
  Object.assign(globalThis, { document: { body, createElement: () => node() } });
  try {
    showProgress(0);
    showProgress(2, '0xabc');
    assert.equal(body.children.length, 1);
    const nodes = all(body);
    assert.equal(nodes.find((n) => n.className === 'now')?.textContent, STEPS[2]);
    assert.equal(nodes.filter((n) => n.className === 'done').length, 2);
    assert.match(nodes.find((n) => n.href)?.href ?? '', /testnet\.explorer\.nervos\.org\/transaction\/0xabc$/);
    hideProgress();
    assert.equal(body.children.length, 0);
  } finally {
    hideProgress();
    delete (globalThis as { document?: unknown }).document;
  }
});
