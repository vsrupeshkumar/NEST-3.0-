"""The five-slide abstract for NEST 3.0, problem statement 01. Every figure is read from benchmarks/safety.

    python3 scripts/nest/deck.py && soffice --headless --convert-to pdf --outdir docs/nest docs/nest/NEST3-PS01-abstract.pptx
"""
import json
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.dml.color import RGBColor
from pptx.enum.chart import XL_CHART_TYPE, XL_LABEL_POSITION, XL_LEGEND_POSITION
from pptx.enum.shapes import MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, PP_ALIGN
from pptx.util import Emu, Inches, Pt

R = json.load(open("benchmarks/safety/results.json"))
T = {t["group"]: t for t in json.load(open("benchmarks/safety/selftest.json"))["totals"]}
B, F = R["blind"]["allPublished"], R["real"]
full, rules, sure = B["withLargeReader"], B["fullSwarm"], B["withLargeReaderStops"]
new, made = R["blind"]["newPublished"]["withLargeReader"], R["blind"]["allWritten"]["withLargeReader"]
right = full["cases"] - full["wrong"]
INK, SOFT, BLUE, RED, GREEN, AMBER, PALE, LINE = (
    RGBColor.from_string(x) for x in ("1F2328", "57606A", "1557C0", "B3261E", "3F7D20", "8A5A00", "EEF4FD", "C9D6EA")
)
P = Presentation()
P.slide_width, P.slide_height = Inches(13.333), Inches(7.5)


def text(s, x, y, w, h, paras, size=16, color=INK, bold=False, font="Arial", align=None, anchor=None):
    f = s.shapes.add_textbox(Inches(x), Inches(y), Inches(w), Inches(h)).text_frame
    f.word_wrap = True
    f.margin_left = f.margin_right = f.margin_top = f.margin_bottom = 0
    if anchor:
        f.vertical_anchor = anchor
    fill(f, paras, size, color, bold, font, align)
    return f


def fill(f, paras, size, color, bold=False, font="Arial", align=None):
    for i, p in enumerate([paras] if isinstance(paras, str) else paras):
        q = f.paragraphs[0] if i == 0 else f.add_paragraph()
        q.space_after = Pt(size * 0.45)
        if align:
            q.alignment = align
        for j, part in enumerate(p.split("**")):
            if part:
                r = q.add_run()
                r.text = part
                r.font.size, r.font.name, r.font.bold = Pt(size), font, bold or j % 2 == 1
                r.font.color.rgb = color


def slide(title, n):
    s = P.slides.add_slide(P.slide_layouts[5])
    t = s.shapes.title
    t.left, t.top, t.width, t.height = Inches(0.6), Inches(0.4), Inches(12.1), Inches(1.0)
    t.text_frame.word_wrap = True
    t.text_frame.vertical_anchor = MSO_ANCHOR.TOP
    t.text_frame.margin_left = 0
    t.text_frame.paragraphs[0].alignment = PP_ALIGN.LEFT
    fill(t.text_frame, title, 26, INK, True, "Georgia")
    t.text_frame.paragraphs[0].alignment = PP_ALIGN.LEFT
    text(s, 0.6, 7.05, 11, 0.3, "NEST 3.0  |  Problem statement 01  |  ContextCourt  |  Team: [name], [members], [college]", 10, SOFT)
    text(s, 12.2, 7.05, 0.55, 0.3, str(n), 10, SOFT, align=PP_ALIGN.RIGHT)
    return s


def box(s, x, y, w, h, head, body, edge=LINE, bg=PALE, size=13):
    b = s.shapes.add_shape(MSO_SHAPE.RECTANGLE, Inches(x), Inches(y), Inches(w), Inches(h))
    b.fill.solid()
    b.fill.fore_color.rgb = bg
    b.line.color.rgb = edge
    b.shadow.inherit = False
    f = b.text_frame
    f.word_wrap = True
    f.vertical_anchor = MSO_ANCHOR.TOP
    f.margin_left = f.margin_right = Inches(0.14)
    f.margin_top = Inches(0.1)
    fill(f, [f"**{head}**", *([body] if isinstance(body, str) else body)], size, INK, align=PP_ALIGN.LEFT)


def arrow(s, x, y):
    a = s.shapes.add_shape(MSO_SHAPE.RIGHT_ARROW, Inches(x), Inches(y), Inches(0.28), Inches(0.24))
    a.fill.solid()
    a.fill.fore_color.rgb = SOFT
    a.line.fill.background()


def table(s, x, y, w, widths, rows, size=13, row=0.4, numeric=False):
    t = s.shapes.add_table(len(rows), len(widths), Inches(x), Inches(y), Inches(w), Inches(row * len(rows))).table
    for i, k in enumerate(widths):
        t.columns[i].width = Inches(k)
    for i, r in enumerate(rows):
        t.rows[i].height = Inches(row)
        for j, v in enumerate(r):
            c = t.cell(i, j)
            c.fill.solid()
            c.fill.fore_color.rgb = BLUE if i == 0 else (PALE if i % 2 == 0 else RGBColor(255, 255, 255))
            c.vertical_anchor = MSO_ANCHOR.MIDDLE
            c.margin_top = c.margin_bottom = Inches(0.03)
            fill(c.text_frame, v, size, RGBColor(255, 255, 255) if i == 0 else INK, i == 0, align=PP_ALIGN.RIGHT if j and numeric else PP_ALIGN.LEFT)
            c.text_frame.paragraphs[0].space_after = Pt(0)


# 1 ------------------------------------------------------------------ approach and methodology
s = slide("A safety case can pass every check and still be wrong", 1)
text(s, 0.6, 1.3, 12.1, 0.8, "Standard checks read one field at a time. The error sits between the fields and the reporter’s own words. We compare the two before the case is finalised, and a person decides.", 16, SOFT)
box(s, 0.6, 2.3, 5.9, 1.55, "The fields: valid", ["Serious: no.  Hospitalisation: not ticked.", "Reaction: Vomiting.  Every standard check passes."], GREEN, RGBColor.from_string("F1F8EC"), 15)
box(s, 6.8, 2.3, 5.9, 1.55, "The narrative: something else", ["“He was admitted to the medical ward on 2 June…”", "A serious case, filed as not serious. It may miss its reporting deadline."], RED, RGBColor.from_string("FDEDEC"), 15)
steps = [
    ("1. Standard checks", "Required fields, allowed values, date order."),
    ("2. Ten specialists", "Each asks one question, such as “did it end the way the field says?”"),
    ("3. Challenger", "Throws out what was denied, long ago, planned, or about a relative."),
    ("4. Reader and judge", "An open language model is asked about each field and each suspect. The judge weighs both."),
    ("5. A person", "Sees both sides, corrects the field, or sends a drafted question."),
]
for i, (h, b) in enumerate(steps):
    box(s, 0.6 + i * 2.46, 4.3, 2.1, 1.75, h, b)
    if i < 4:
        arrow(s, 2.74 + i * 2.46, 5.05)
text(s, 0.6, 6.3, 12.1, 0.6, "Verdicts: **Stop** (settle it first), **Review**, **Clear**, or **Not checked**. What it finds in a narrative is quoted word for word.", 15)

# 2 ------------------------------------------------------------------ model choice and setup
s = slide("Small models that can show their reasons", 2)
table(s, 0.6, 1.45, 12.1, [2.6, 4.9, 4.6], [
    ["Part", "What it is", "Why this choice"],
    ["Specialists", "Eight that compare the narrative with the fields, plus peers and duplicates", "Each asks one question and can be checked alone"],
    ["Peers", f"Statistics learned from {F['learnedFrom']:,} real FDA reports", "Knows what is usual for a drug or an event"],
    ["Challenger", "Rules for denial, history, relatives, plans and questions", "Can only throw out, and says why"],
    ["Judge", f"Logistic regression on {R['judge']['findings']} labelled findings", "Weights can be read and audited"],
    ["Language reader", "Qwen3 4B, open. Asked about each field, and twice about each suspect: is this true?", "Reads wording the rules miss. Writes no text"],
    ["Duplicates", "Weighted match on drug, event, dates and patient", "Finds one case sent in by two reporters"],
], 14, 0.46)
box(s, 0.6, 5.15, 3.85, 1.6, "Private by design", "Runs on the reviewer’s own computer, the language model too. No graphics card needed. No case leaves it.", size=14)
box(s, 4.72, 5.15, 3.85, 1.6, "Same case, same ruling", "No randomness in the rules, and the model only gives a score. Each ruling has a receipt.", size=14)
box(s, 8.85, 5.15, 3.85, 1.6, "Fits the current process", "Sits before finalisation and reads E2B(R2) XML exports. Other AI agents can call it as a tool (MCP).", size=14)

# 3 ------------------------------------------------------------------ training and evaluation
s = slide("Built on one set of cases, tested on locked ones", 3)
box(s, 0.6, 1.45, 5.9, 2.2, "Learning", [
    f"**Peers:** {F['learnedFrom']:,} FDA FAERS reports from 2025 Q4. Public domain, coded fields only.",
    f"**Judge and rules:** {R['judge']['cases']} cases with narratives, half of them wrong. 80 come from published case reports, the rest are made up.",
], size=14)
box(s, 6.8, 1.45, 5.9, 2.2, "Testing", [
    f"**Peers:** {F['tested']:,} later FDA reports from 2026 Q2, with errors planted in them.",
    f"**Whole swarm:** {full['cases']} published case reports, coded by AI that never saw the detector and locked by hash. Nothing had been run on {new['cases']} of them before.",
], size=14)
S, D, X = F["seriousness"], F["dose"], F["sex"]
table(s, 0.6, 3.95, 12.1, [6.5, 2.8, 2.8], [
    ["On real FDA reports", "Errors caught", "False alarms"],
    ["Serious report marked as not serious", f"{S['tickRemoved']['caughtPct']}%", f"{S['leftAlone']['raisedPct']}%"],
    ["Dose ten times too large", f"{D['timesTen']['caughtPct']}%", f"{D['leftAlone']['raisedPct']}%"],
    ["Dose a thousand times too large (mcg entered as mg)", f"{D['timesThousand']['caughtPct']}%", f"{D['leftAlone']['raisedPct']}%"],
    ["Sex switched, where the event belongs to one sex", f"{X['flipped']['caughtPct']}%", f"{X['leftAlone']['raisedPct']}%"],
], 14, 0.4, numeric=True)
text(s, 0.6, 6.15, 12.1, 0.8, [f"Predicting seriousness from drug, event and age: AUC {S['auc']:.2f}. **It also tests itself on every new file:** it hides known mistakes in copies of the cases, counts how many it finds, and says how many real errors are likely left. On {T['published']['sets']} sets of published reports it said {T['published']['saidLeft']:.0f} were left; the truth was {T['published']['trulyLeft']:.0f}. On other styles it said {T['written']['saidLeft']:.0f}; the truth was {T['written']['trulyLeft']:.0f}."], 14, SOFT)

# 4 ------------------------------------------------------------------ results
s = slide(f"It found {full['caught']} of {full['wrong']} hidden errors. Standard checks found {B['standardChecks']['caught']}.", 4)
d = CategoryChartData()
d.categories = ["Standard checks", "Without a reader", "Small reader (2B)", "Large reader (4B)", "Large, only “Stop”"]
order = [B[k] for k in ("standardChecks", "fullSwarm", "withReader", "withLargeReader", "withLargeReaderStops")]
d.add_series(f"Wrong cases caught (of {full['wrong']})", [o["caught"] for o in order])
d.add_series(f"Correct cases raised by mistake (of {right})", [o["falseAlarms"] for o in order])
c = s.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(0.6), Inches(1.45), Inches(7.4), Inches(4.6), d).chart
c.has_legend, c.legend.position, c.legend.include_in_layout = True, XL_LEGEND_POSITION.TOP, False
c.legend.font.size = Pt(13)
c.value_axis.visible = False
c.value_axis.has_major_gridlines = False
c.value_axis.maximum_scale, c.value_axis.minimum_scale = full["wrong"], 0
c.category_axis.tick_labels.font.size = Pt(13)
c.plots[0].gap_width, c.plots[0].overlap = 60, -5
for q, col in zip(c.plots[0].series, (BLUE, RGBColor.from_string("D08A1D"))):
    q.format.fill.solid()
    q.format.fill.fore_color.rgb = col
    q.data_labels.show_value = True
    q.data_labels.font.size = Pt(14)
    q.data_labels.position = XL_LABEL_POSITION.OUTSIDE_END
k = {n: v for n, v in B["byKind"].items() if v["issues"] >= 5}
rate = lambda n: k[n]["withLargeReader"] / k[n]["issues"]
WORDS = {"action": "action taken", "coding": "wrong reaction terms", "dose": "doses", "drug": "wrong or missing drugs", "lab": "lab results", "missing-event": "missing events", "outcome": "outcomes", "patient": "patient details", "seriousness": "seriousness", "timeline": "dates"}
said = lambda n: f"{WORDS[n]} ({k[n]['withLargeReader']} of {k[n]['issues']})"
best, worst = max(k, key=rate), min(k, key=rate)
V = B["verdictsLarge"]["STOP"]
text(s, 8.4, 1.5, 4.3, 4.6, [
    f"**What the reader adds:** the swarm catches {full['caught']} instead of {rules['caught']} and raises {full['falseAlarms']} correct cases instead of {rules['falseAlarms']}.",
    f"**When it says Stop,** {V[0]} of {sum(V)} cases really were wrong.",
    f"**First look:** on the {new['cases']} reports nothing had been run on, it caught {new['caught']} of {new['wrong']} and raised {new['falseAlarms']}.",
    f"**Strongest:** {said(best)}. **Weakest:** {said(worst)}.",
    f"**Made-up cases in other styles:** {made['caught']} of {made['wrong']} caught, {made['falseAlarms']} of {made['cases'] - made['wrong']} raised.",
], 15)
text(s, 0.6, 6.2, 12.1, 0.7, f"{full['cases']} cases are few. The true share caught could be {full['caughtBetween'][0]:.0f}% to {full['caughtBetween'][1]:.0f}%, and the false alarm rate {full['falseAlarmBetween'][0]:.0f}% to {full['falseAlarmBetween'][1]:.0f}% (95% intervals).", 14, SOFT)

# 5 ------------------------------------------------------------------ challenges and next steps
s = slide("What is hard, and what we would do next", 5)
table(s, 0.6, 1.45, 12.1, [4.4, 7.7], [
    ["Challenge", "What we would do in the Build stage"],
    ["Published reports are tidier than what a company receives", "Test on de-identified cases, with safety staff marking the errors"],
    [f"Letters and call notes: only {made['caught']} of {made['wrong']} caught", "Learn from more styles, and train the open model on reviewed cases"],
    [f"{full['falseAlarms']} of {right} correct cases were raised by mistake", "Let reviewers accept or reject each finding, and retrain the judge on that"],
    ["Our event list is small and is not MedDRA", "Connect a licensed MedDRA dictionary"],
    ["English only", "Add other reporting languages, starting with Hindi"],
], 14, 0.55)
box(s, 0.6, 5.05, 5.9, 1.65, "Responsible use", "It never edits a case and never finalises one. It shows its quote, its reason and what it threw out, so a person can disagree.", size=14)
box(s, 6.8, 5.05, 5.9, 1.65, "Already working", "Check a whole export file, accept or reject each finding, test the swarm on that very file, see mistakes that keep coming back, and download the list.", size=14)

P.core_properties.title = "NEST 3.0 PS01: hidden errors in safety cases"
P.core_properties.author = ""
P.save("docs/nest/NEST3-PS01-abstract.pptx")
