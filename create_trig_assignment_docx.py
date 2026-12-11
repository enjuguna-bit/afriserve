from docx import Document
from docx.shared import Inches, Pt, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT, WD_CELL_VERTICAL_ALIGNMENT
from docx.oxml import OxmlElement
from docx.oxml.ns import qn
from docx.enum.section import WD_SECTION
import os

OUT = 'output/docx/trigonometry_assignment_completed.docx'
os.makedirs(os.path.dirname(OUT), exist_ok=True)
doc = Document()
sec = doc.sections[0]
sec.top_margin = Inches(0.75); sec.bottom_margin = Inches(0.75); sec.left_margin = Inches(0.9); sec.right_margin = Inches(0.9)

styles = doc.styles
for name in ['Normal','Body Text']:
    st=styles[name]; st.font.name='Times New Roman'; st._element.rPr.rFonts.set(qn('w:eastAsia'),'Times New Roman'); st.font.size=Pt(12)
    st.paragraph_format.line_spacing=2; st.paragraph_format.space_after=Pt(0)
for name,size in [('Title',18),('Heading 1',14),('Heading 2',12)]:
    st=styles[name]; st.font.name='Times New Roman'; st._element.rPr.rFonts.set(qn('w:eastAsia'),'Times New Roman'); st.font.size=Pt(size); st.font.bold=True; st.font.color.rgb=RGBColor(0,0,0)
    st.paragraph_format.line_spacing=2; st.paragraph_format.space_before=Pt(6); st.paragraph_format.space_after=Pt(0)

def p(text='', style='Normal', bold_prefix=None):
    para=doc.add_paragraph(style=style)
    if bold_prefix and text.startswith(bold_prefix):
        para.add_run(bold_prefix).bold=True; para.add_run(text[len(bold_prefix):])
    else: para.add_run(text)
    return para
def bullet(text):
    para=doc.add_paragraph(style='Normal'); para.style='List Bullet'; para.paragraph_format.line_spacing=2; para.add_run(text); return para
def page(): doc.add_page_break()
def shade(cell, fill='D9EAF7'):
    tcPr=cell._tc.get_or_add_tcPr(); shd=OxmlElement('w:shd'); shd.set(qn('w:fill'),fill); tcPr.append(shd)
def table(rows, widths=None):
    t=doc.add_table(rows=len(rows), cols=len(rows[0])); t.alignment=WD_TABLE_ALIGNMENT.CENTER; t.style='Table Grid'
    for i,row in enumerate(rows):
        for j,val in enumerate(row):
            c=t.cell(i,j); c.vertical_alignment=WD_CELL_VERTICAL_ALIGNMENT.CENTER
            c.text=str(val)
            for para in c.paragraphs:
                para.paragraph_format.line_spacing=1.15; para.paragraph_format.space_after=Pt(0)
                for run in para.runs: run.font.name='Times New Roman'; run.font.size=Pt(10); run._element.rPr.rFonts.set(qn('w:eastAsia'),'Times New Roman')
            if i==0:
                shade(c,'173F5F')
                for para in c.paragraphs:
                    for run in para.runs: run.font.bold=True; run.font.color.rgb=RGBColor(255,255,255)
    if widths:
        for row in t.rows:
            for i,w in enumerate(widths): row.cells[i].width=Inches(w)
    return t
def hyperlink(paragraph, text, url):
    part=paragraph.part; rid=part.relate_to(url,'http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink',is_external=True)
    link=OxmlElement('w:hyperlink'); link.set(qn('r:id'),rid); run=OxmlElement('w:r'); rPr=OxmlElement('w:rPr'); color=OxmlElement('w:color'); color.set(qn('w:val'),'0563C1'); rPr.append(color); u=OxmlElement('w:u'); u.set(qn('w:val'),'single'); rPr.append(u); run.append(rPr); t=OxmlElement('w:t'); t.text=text; run.append(t); link.append(run); paragraph._p.append(link)

# Title page
title_para = p('Trigonometry Assignment','Normal')
title_para.alignment=WD_ALIGN_PARAGRAPH.CENTER
for run in title_para.runs:
    run.font.name='Times New Roman'; run.font.size=Pt(18); run.font.bold=True; run.font.color.rgb=RGBColor(0,0,0)
p('Completed responses to Tasks 1-4').alignment=WD_ALIGN_PARAGRAPH.CENTER
p('Trigonometric Functions, Graphs and Inverse Functions').alignment=WD_ALIGN_PARAGRAPH.CENTER
p('Course source: Abramson, J. (2021), Algebra and Trigonometry (2nd ed.), OpenStax.').alignment=WD_ALIGN_PARAGRAPH.CENTER
page()

p('Task 1 - Point on the Unit Circle','Heading 1')
p('Given point A = (sqrt(3)/2, 1/2). On the unit circle, a point at angle theta has coordinates (cos(theta), sin(theta)). Therefore, cos(theta) = sqrt(3)/2 and sin(theta) = 1/2.')
p('i. The six trigonometric values','Heading 2')
table([['Function','Formula','Substitution and value'],['sin(theta)','sin(theta) = y','sin(theta) = 1/2'],['cos(theta)','cos(theta) = x','cos(theta) = sqrt(3)/2'],['tan(theta)','tan = sin/cos','(1/2)/(sqrt(3)/2) = sqrt(3)/3'],['csc(theta)','csc = 1/sin','2'],['sec(theta)','sec = 1/cos','2sqrt(3)/3'],['cot(theta)','cot = cos/sin','sqrt(3)']], [1.2,2,3.1])
p('ii. Quadrant','Heading 2')
p('Both coordinates are positive: x = sqrt(3)/2 > 0 and y = 1/2 > 0. Therefore point A lies in Quadrant I. In Quadrant I, all six trigonometric functions are positive.')
p('iii. Angle and reference angle','Heading 2')
p('The coordinates (sqrt(3)/2, 1/2) correspond to 30 degrees, or pi/6 radians. The principal angle from the positive x-axis is theta = pi/6. Because the prompt mentions completing one revolution, a coterminal angle after one full turn is 2pi + pi/6 = 13pi/6, or 390 degrees. The reference angle is the smallest positive acute angle with the x-axis, so theta_ref = pi/6 (30 degrees).')
page()

p('Task 2 - Angles of Elevation and Distances','Heading 1')
p('Alice observes the top of a 6 m tree. Her horizontal distance from the tree is 4 m at point A and 2 m at point B. The angles are angles of elevation because each is measured upward from a horizontal line of sight.')
p('i. Find the angles at A and B','Heading 2')
p('At A, opposite = 6 and adjacent = 4. Use tangent: tan(A) = opposite/adjacent = 6/4 = 3/2. Therefore A = arctan(3/2) = arctan(1.5) approximately 56.31 degrees.')
p('At B, opposite = 6 and adjacent = 2. Thus tan(B) = 6/2 = 3, so B = arctan(3) approximately 71.57 degrees.')
p('These are called angles of elevation. An angle of elevation is the angle between the observer\'s horizontal line and the upward line of sight to the object.')
p('ii. Compare the angles','Heading 2')
p('A is approximately 56.31 degrees and B is approximately 71.57 degrees. Therefore B > A. Moving closer reduces the adjacent side while the height stays fixed, so opposite/adjacent becomes larger and the angle of elevation increases.')
p('iii. Distances from the object to A and B','Heading 2')
p('Use the Pythagorean theorem: hypotenuse^2 = vertical^2 + horizontal^2.')
p('Distance at A = sqrt(6^2 + 4^2) = sqrt(36 + 16) = sqrt(52) = 2sqrt(13) approximately 7.21 m.')
p('Distance at B = sqrt(6^2 + 2^2) = sqrt(36 + 4) = sqrt(40) = 2sqrt(10) approximately 6.32 m.')
page()

p('Task 3 - Equations and Graph Interpretation','Heading 1')
p('a. Write a sine or cosine function','Heading 2')
p('Given midline = 5, amplitude = 13, period = 2pi and phase shift = 0. Use y = A sin(B(x-C)) + D. Amplitude gives A = 13; midline gives D = 5; phase shift gives C = 0; and period = 2pi/|B|, so B = 1.')
p('Answer: y = 13 sin(x) + 5. An equally valid answer is y = 13 cos(x) + 5, because both have the required amplitude, period, midline and zero phase shift.')
p('b. Analyze y = 15 tan(pi*x/3 + 2)','Heading 2')
p('The inside coefficient is B = pi/3. The vertical stretch factor is |A| = 15 and the period is pi/|B| = pi/(pi/3) = 3.')
p('For the phase shift, set the argument equal to zero: pi*x/3 + 2 = 0. Thus x = -6/pi, so the graph shifts left by 6/pi units.')
p('Vertical asymptotes occur when the tangent argument equals pi/2 + k*pi, where k is any integer: pi*x/3 + 2 = pi/2 + k*pi. Solving gives x = 3/2 - 6/pi + 3k.')
p('The domain is all real x except x = 3/2 - 6/pi + 3k. The range of a nonconstant tangent function is all real numbers.')
p('c. Coordinates from the supplied graph','Heading 2')
p('The graph has a maximum at theta = 0 degrees with y = 1 and a minimum at theta = 180 degrees with y = -1. This identifies it as y = cos(theta), with theta measured in degrees.')
table([['Point','Coordinate','Reason'],['a','(-315 degrees, sqrt(2)/2)','cos(-315 degrees) = sqrt(2)/2'],['b','(-135 degrees, -sqrt(2)/2)','cos(-135 degrees) = -sqrt(2)/2'],['c','(-90 degrees, 0)','cos(-90 degrees) = 0'],['d','(135 degrees, -sqrt(2)/2)','cos(135 degrees) = -sqrt(2)/2'],['e','(180 degrees, -1)','cos(180 degrees) = -1'],['f','(225 degrees, -sqrt(2)/2)','cos(225 degrees) = -sqrt(2)/2']], [0.7,2.3,3.3])
if os.path.exists('tmp/pdfs/trig_assignment_assets/cosine_graph.png'):
    doc.add_picture('tmp/pdfs/trig_assignment_assets/cosine_graph.png', width=Inches(5.9)); doc.paragraphs[-1].alignment=WD_ALIGN_PARAGRAPH.CENTER
p('GeoGebra input: y = cos(x) using degree mode or the degree symbol. Reproduce the graph at https://www.geogebra.org/calculator.')
page()

p('Task 4 - A Trigonometric Function and Its Inverse','Heading 1')
p('I choose f(x) = cos(x) because cosine becomes one-to-one when its domain is restricted to [0, pi]. Its inverse is f^(-1)(y) = arccos(y), with domain [-1, 1] and range [0, pi]. This restriction is essential because cosine is periodic on all real numbers.')
table([['x','0','pi/3','2pi/3','pi/2','pi','4pi/3','2pi'],['y = f(x) = cos(x)','1','1/2','-1/2','0','-1','-1/2','1'],['f^(-1)(y) = arccos(y)','0','pi/3','2pi/3','pi/2','pi','2pi/3','0']], [1.65,0.5,0.6,0.7,0.6,0.5,0.7,0.5])
p('The inverse row repeats values because 4pi/3 and 2pi lie outside the restricted domain [0, pi]. The inverse is evaluated from the y-value using the principal arccos range [0, pi]. Thus arccos(-1/2) = 2pi/3 and arccos(1) = 0; these are not the original unrestricted cosine inputs.')
p('i-ii. Graphs','Heading 2')
p('In GeoGebra, enter y = cos(x), y = acos(x), and y = x. For the inverse-function relationship, graph the restricted branch y = cos(x) with 0 <= x <= pi, not the entire periodic cosine graph. The inverse is the reflection of that restricted branch across y = x.')
if os.path.exists('tmp/pdfs/trig_assignment_assets/inverse_graph.png'):
    doc.add_picture('tmp/pdfs/trig_assignment_assets/inverse_graph.png', width=Inches(5.5)); doc.paragraphs[-1].alignment=WD_ALIGN_PARAGRAPH.CENTER
p('GeoGebra input: y = cos(x), y = acos(x), y = x. For the restricted branch use Function(cos(x), 0, pi).')
page()

p('Task 4(iii) - Interpretation','Heading 2')
p('Periodicity: cosine repeats every 2pi radians, so cos(x + 2pi) = cos(x). In the table, f(0) = 1 and f(2pi) = 1, demonstrating one full cycle. The values at pi/3 and 4pi/3 are different because the angles lie in different quadrants.')
p('Domain and range of f: for the full cosine function, the domain is all real numbers and the range is [-1, 1]. For the restricted function used to define the inverse, the domain is [0, pi] and the range remains [-1, 1].')
p('Domain and range of f^(-1): arccos has domain [-1, 1] and range [0, pi]. The inverse domain is the original function\'s range, and the inverse range is the original restricted function\'s domain.')
p('Even, odd or neither: cosine is even because cos(-x) = cos(x), so its graph is symmetric about the y-axis. Arccos is neither even nor odd. For example, arccos(1/2) = pi/3, while arccos(-1/2) = 2pi/3; this is not equal to pi/3 and not equal to -pi/3.')
p('Conclusion: cosine is periodic and even; arccos is non-periodic and neither even nor odd. The inverse is a function only after cosine is restricted to a one-to-one interval such as [0, pi].')
p('References','Heading 1')
pr=p('Abramson, J. (2021). Algebra and trigonometry (2nd ed.). OpenStax. '); hyperlink(pr,'https://openstax.org/details/books/algebra-and-trigonometry-2e','https://openstax.org/details/books/algebra-and-trigonometry-2e')
pr=p('OpenStax. (2021). Algebra and trigonometry 2e, Sections 7.3, 8.1 and 8.3. '); hyperlink(pr,'https://openstax.org/books/algebra-and-trigonometry-2e/','https://openstax.org/books/algebra-and-trigonometry-2e/')
pr=p('GeoGebra. (n.d.). Graphing calculator. '); hyperlink(pr,'https://www.geogebra.org/calculator','https://www.geogebra.org/calculator')
p('If your instructor requires evidence that GeoGebra was used, replace the reference plots with screenshots from your own GeoGebra session.')

doc.save(OUT); print(OUT)
