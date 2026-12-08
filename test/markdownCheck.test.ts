/*-------------------------------------------------
 * MindStream — VS Code Extension
 * Copyright (c) 2026 Abdulla Aldosari
 * Licensed under MIT
 * See LICENSE in the project root for details.
 *-------------------------------------------------*/

import * as assert from "assert";
import { MARKDOWN_CHECK_SETTING, checkInlineText, checkMarkdown, checkNotes, describeIssues, isMarkdownCheckOn, previewWarning } from "../src/markdownCheck";

const rules = (text: string) => checkMarkdown(text).map((i) => `${i.rule}@${i.line}`);

describe("checkMarkdown: hidden tags", () => {
  it("reports a tag that is not an HTML element, once per line", () => {
    assert.deepStrictEqual(rules("<type>(<scope>): <subject>"), ["hiddenTag@1"]);
    assert.deepStrictEqual(rules("ok\nPromise<void> and <My-Tag attr=1>"), ["hiddenTag@2"]);
  });

  it("leaves HTML elements, comments, automatic links, and plain angle brackets alone", () => {
    const text = '<br> <BR/> <details> <img src="a"> <a href="x">l</a> <https://example.com> <me@example.com> <!-- c --> a < b and c > d, Map<string, number>';
    assert.deepStrictEqual(rules(text), []);
  });

  it("leaves a tag with a backslash, between backticks, or in a code block alone", () => {
    assert.deepStrictEqual(rules("\\<type> and `<type>` and ``a <x> ` b``"), []);
    assert.deepStrictEqual(rules("```\n<type>\n```\n~~~\n<scope>\n~~~"), []);
    assert.deepStrictEqual(rules("    <type> indented code"), []);
  });

  it("reports the line of the tag, counting every line", () => {
    assert.deepStrictEqual(rules("a\n\n```\n<x>\n```\n<y>"), ["hiddenTag@6"]);
    assert.deepStrictEqual(rules("a\r\nb\r\n<y>"), ["hiddenTag@3"]);
  });
});

describe("checkMarkdown: a line of text above --- or ===", () => {
  it("reports --- and === right under a paragraph line", () => {
    assert.deepStrictEqual(rules("Title\n---"), ["headingByDivider@2"]);
    assert.deepStrictEqual(rules("one\ntwo\n==="), ["headingByDivider@3"]);
    assert.deepStrictEqual(rules("text\n-----   "), ["headingByDivider@2"]);
  });

  it("leaves a divider that follows a blank line, a heading, a list item, a quote, or the start", () => {
    assert.deepStrictEqual(rules("text\n\n---"), []);
    assert.deepStrictEqual(rules("---\ntext"), []);
    assert.deepStrictEqual(rules("# Heading\n---"), []);
    assert.deepStrictEqual(rules("- item\n---"), []);
    assert.deepStrictEqual(rules("> quote\n---"), []);
    assert.deepStrictEqual(rules("| a |\n| - |\n---"), []);
  });

  it("leaves a divider after a code block and a thematic break", () => {
    assert.deepStrictEqual(rules("```\ncode\n```\n---"), []);
    assert.deepStrictEqual(rules("***\n---"), []);
  });

  it("does not count two dashes or a divider with other text", () => {
    assert.deepStrictEqual(rules("text\n--"), []);
    assert.deepStrictEqual(rules("text\n--- more"), []);
  });
});

describe("checkMarkdown: a code block that is never closed", () => {
  it("reports the line that opens it", () => {
    assert.deepStrictEqual(rules("intro\n```js\nconst a = 1;"), ["unclosedCodeBlock@2"]);
    assert.deepStrictEqual(rules("~~~\nx"), ["unclosedCodeBlock@1"]);
  });

  it("accepts a closed block, a longer closing fence, and a fence of the other kind inside", () => {
    assert.deepStrictEqual(rules("```\ncode\n```"), []);
    assert.deepStrictEqual(rules("```\ncode\n`````"), []);
    assert.deepStrictEqual(rules("~~~\n```\n~~~"), []);
  });

  it("does not treat a fence that is shorter than the opening as its end", () => {
    assert.deepStrictEqual(rules("````\ncode\n```"), ["unclosedCodeBlock@1"]);
  });

  it("does not read a line of three backticks with a backtick after it as a fence", () => {
    assert.deepStrictEqual(rules("```inline``` is not a fence"), []);
  });

  describe("checkMarkdown: a backslash that disappears in a Windows path", () => {
    it("reports a backslash before a punctuation mark, as in a folder with brackets", () => {
      assert.deepStrictEqual(rules("C:\\Users\\Abdulla\\Desktop\\(PhotosStuck) KeyTest\\"), ["hiddenBackslash@1"]);
      assert.deepStrictEqual(rules("see d:\\dev\\[old]\\file.txt now"), ["hiddenBackslash@1"]);
      assert.deepStrictEqual(rules("C:\\a\\_private\\b"), ["hiddenBackslash@1"]);
    });

    it("leaves a path whose backslashes are followed by letters or digits", () => {
      assert.deepStrictEqual(rules("C:\\Users\\Abdulla\\Desktop\\PhotosStuckKeyTest\\"), []);
      assert.deepStrictEqual(rules("C:\\a\\1\\b2"), []);
    });

    it("reports a backslash that ends a line only when the paragraph goes on", () => {
      assert.deepStrictEqual(rules("C:\\Users\\dev\\\nnext line"), ["hiddenBackslash@1"]);
      assert.deepStrictEqual(rules("C:\\Users\\dev\\\n\nnext"), []);
      assert.deepStrictEqual(rules("C:\\Users\\dev\\"), []);
      assert.deepStrictEqual(rules("C:\\Users\\dev\\\n```\ncode\n```"), []);
    });

    it("shows two backslashes as one on purpose, so it is not reported", () => {
      assert.deepStrictEqual(rules("C:\\a\\\\(b)"), []);
    });

    it("reports a network path, which loses one of its two leading backslashes", () => {
      assert.deepStrictEqual(rules("open \\\\server\\share\\file"), ["hiddenBackslash@1"]);
      assert.deepStrictEqual(rules("(\\\\nas.local\\docs)"), ["hiddenBackslash@1"]);
    });

    it("leaves a network path in backticks, a lone double backslash, and text that is not a path", () => {
      assert.deepStrictEqual(rules("`\\\\server\\share`"), []);
      assert.deepStrictEqual(rules("a \\\\ b"), []);
      assert.deepStrictEqual(rules("escape with \\* here and \\# there"), []);
    });

    it("leaves a path between backticks or inside a code block", () => {
      assert.deepStrictEqual(rules("`C:\\a\\(b)`"), []);
      assert.deepStrictEqual(rules("```\nC:\\a\\(b)\n```"), []);
    });
  });

  describe("checkMarkdown: what is not reported", () => {
    it("leaves text a writer may mean: headings, lists, entities, stars, underscores, links", () => {
      const text = "#hashtag\n# Heading\n- item\n1. one\n> quote\n&amp; &nbsp;\nsnake_case_name a * b * c\n[text](broken\n";
      assert.deepStrictEqual(rules(text), []);
    });

    it("returns nothing for an empty text and a text of plain lines", () => {
      assert.deepStrictEqual(rules(""), []);
      assert.deepStrictEqual(rules("one\ntwo\nthree"), []);
    });

    it("returns every problem in line order", () => {
      assert.deepStrictEqual(rules("<a1>\ntext\n---\nC:\\a\\(b)\n```\nx"), ["hiddenTag@1", "headingByDivider@3", "hiddenBackslash@4", "unclosedCodeBlock@5"]);
    });
  });

  describe("checkInlineText", () => {
    it("reads a title or a task title for hidden tags and hidden backslashes only", () => {
      assert.deepStrictEqual(
        checkInlineText("Format <type>: <subject>").map((i) => i.rule),
        ["hiddenTag"]
      );
      assert.deepStrictEqual(
        checkInlineText("Open C:\\a\\(b)").map((i) => i.rule),
        ["hiddenBackslash"]
      );
      assert.deepStrictEqual(checkInlineText("Title ---"), []);
      assert.deepStrictEqual(checkInlineText("```"), []);
      assert.deepStrictEqual(checkInlineText("a `<type>` b <br>"), []);
    });
  });

  describe("describeIssues", () => {
    const issues = checkMarkdown("<a1>\n<b1>\n<c1>\n<d1>\n<e1>");

    it("names the first three problems with their lines, and counts the rest", () => {
      assert.strictEqual(describeIssues(issues), "Line 1: <a1> is hidden. Line 2: <b1> is hidden. Line 3: <c1> is hidden. +2 more.");
    });

    it("writes no count when every problem fits", () => {
      assert.strictEqual(describeIssues(issues.slice(0, 2)), "Line 1: <a1> is hidden. Line 2: <b1> is hidden.");
      assert.strictEqual(describeIssues([]), "");
    });

    it("shortens a long tag", () => {
      const [issue] = checkMarkdown("<a-very-long-tag-name-here attr=1>");
      assert.ok(issue.message.length < 40, issue.message);
      assert.ok(issue.message.includes("..."));
    });
  });

  describe("checkNotes", () => {
    it("lists only the notes with a problem, with the field of each one", () => {
      const warnings = checkNotes([
        { title: "Clean", description: "plain", tasks: [{ title: "step" }] },
        { title: "Fix <type>", description: "a\n<x1>", tasks: [{ title: "ok" }, { title: "Show <scope>" }] },
      ]);
      assert.deepStrictEqual(warnings, [
        {
          title: "Fix <type>",
          problems: ["title: <type> is hidden", "description, line 2: <x1> is hidden", "task 2: <scope> is hidden"],
        },
      ]);
    });

    it("accepts a note without a description or tasks, and no notes", () => {
      assert.deepStrictEqual(checkNotes([{ title: "Only a title" }]), []);
      assert.deepStrictEqual(checkNotes([]), []);
    });
  });

  it("reports nothing for what is inside the open block", () => {
    assert.deepStrictEqual(rules("```\n<type>\nC:\\a\\(b)"), ["unclosedCodeBlock@1"]);
  });
});

describe("previewWarning", () => {
  it("is undefined for a text without a problem and for an empty text", () => {
    assert.strictEqual(previewWarning("plain text\n\n---\n\nmore"), undefined);
    assert.strictEqual(previewWarning(""), undefined);
  });

  it("says what is wrong and where, for the first three problems", () => {
    assert.strictEqual(
      previewWarning("<a1>\n<b1>\ntext\n---\n<c1>"),
      "This note has Markdown that a preview hides or changes. Line 1: <a1> is hidden. Line 2: <b1> is hidden. Line 4: the text above --- becomes a heading. +1 more."
    );
  });

  it("does not return the text, so nothing in it can be changed", () => {
    assert.ok(!previewWarning("<a1>")!.includes("\n"));
  });
});

describe("the markdownCheck.warn setting", () => {
  it("is on unless it is explicitly false, so an odd value never turns it off", () => {
    assert.strictEqual(isMarkdownCheckOn(undefined), true);
    assert.strictEqual(isMarkdownCheckOn(true), true);
    assert.strictEqual(isMarkdownCheckOn("false"), true);
    assert.strictEqual(isMarkdownCheckOn(0), true);
    assert.strictEqual(isMarkdownCheckOn(false), false);
  });

  it("is the one setting declared in package.json, on by default, with a description", () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const props = (require("../package.json") as { contributes: { configuration: { properties: Record<string, { type: string; default: unknown; description: string }> } } })
      .contributes.configuration.properties;
    const setting = props[`mindstream.${MARKDOWN_CHECK_SETTING}`];
    assert.strictEqual(setting.type, "boolean");
    assert.strictEqual(setting.default, true);
    assert.ok(setting.description.length > 40);
    assert.ok(!("mindstream.export.preserveLineBreaks" in props));
    assert.ok(!("mindstream.export.escapeHtmlTags" in props));
  });
});
