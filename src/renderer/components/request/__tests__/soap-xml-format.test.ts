/** @vitest-environment jsdom */
import { expect, it } from 'vitest';
import { parseXml, prettyPrintXml } from '../soap-xml-helpers';

it('indents XML while preserving mixed content, escaping, CDATA, instructions, and comments', () => {
  const mixed = '<p> keep &amp; <b> mixed </b> tail </p>';
  const preserved = '<pre xml:space="preserve"> <child/> </pre>';
  const source =
    '<?xml version="1.0" standalone="yes"?><?test ok?><root><!--x--><a key="&quot;">&lt;</a><b><![CDATA[<&]]></b>' +
    mixed +
    preserved +
    '</root>';
  const formatted = prettyPrintXml(parseXml(source).document!, source);
  expect(formatted).toContain(
    '<?xml version="1.0" standalone="yes"?>\n<?test ok?>\n<root>\n  <!--x-->'
  );
  expect(formatted).toContain(mixed);
  expect(formatted).toContain(preserved);
  expect(formatted).toContain('<![CDATA[<&]]>');
  const parsed = parseXml(formatted);
  expect(parsed.valid).toBe(true);
  expect(parsed.document?.querySelector('a')?.textContent).toBe('<');
  expect(parsed.document?.querySelector('a')?.getAttribute('key')).toBe('"');
});

it('retains internal DTD declarations and omits unsolicited XML declarations', () => {
  const source =
    '<!DOCTYPE sample [<!ENTITY value "x">]><sample>&value;</sample>';
  expect(prettyPrintXml(parseXml(source).document!, source)).toBe(source);
  const simple = '<root><value>  </value></root>';
  expect(prettyPrintXml(parseXml(simple).document!, simple)).toBe(
    '<root>\n  <value>  </value>\n</root>'
  );
});
