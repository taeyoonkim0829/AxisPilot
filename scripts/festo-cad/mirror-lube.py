# Mirrors an ELGT-BS central lubrication LV option file into its LH file (see lube.test.ts)
# Mirror a STEP assembly across the plane x = c: every leaf part (its name kept) under one assembly `name` under a root
import sys
from OCP.STEPCAFControl import STEPCAFControl_Reader, STEPCAFControl_Writer
from OCP.STEPControl import STEPControl_AsIs
from OCP.TDocStd import TDocStd_Document
from OCP.TCollection import TCollection_ExtendedString
from OCP.XCAFDoc import XCAFDoc_DocumentTool
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDataStd import TDataStd_Name
from OCP.TopLoc import TopLoc_Location
from OCP.gp import gp_Trsf, gp_Ax2, gp_Pnt, gp_Dir
from OCP.BRepBuilderAPI import BRepBuilderAPI_Transform
from OCP.Interface import Interface_Static
src, dst, c, top = sys.argv[1], sys.argv[2], float(sys.argv[3]), sys.argv[4]

def new_doc():
    d = TDocStd_Document(TCollection_ExtendedString("XmlOcaf"))
    return d, XCAFDoc_DocumentTool.ShapeTool_s(d.Main())
doc, st = new_doc()
r = STEPCAFControl_Reader(); r.SetNameMode(True)
assert r.ReadFile(src) == 1 and r.Transfer(doc)

def name_of(label):
    n = TDataStd_Name()
    return n.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), n) else "PART"

GENERIC = {'COMPOUND', 'SHELL', 'SOLID', 'PART'}
def generic(label):
    # a part whose body the reader split into unnamed solids: kept whole
    kids = TDF_LabelSequence(); st.GetComponents_s(label, kids)
    for i in range(1, kids.Length() + 1):
        ref = TDF_Label(); st.GetReferredShape_s(kids.Value(i), ref)
        if st.IsAssembly_s(ref) or name_of(ref) not in GENERIC: return False
    return kids.Length() > 0
leaves = []
def walk(label, loc):
    if st.IsReference_s(label):
        ref = TDF_Label(); st.GetReferredShape_s(label, ref)
        walk(ref, loc.Multiplied(st.GetLocation_s(label)))
    elif st.IsAssembly_s(label) and not generic(label):
        kids = TDF_LabelSequence(); st.GetComponents_s(label, kids)
        for i in range(1, kids.Length() + 1): walk(kids.Value(i), loc)
    else:
        leaves.append((name_of(label), st.GetShape_s(label).Moved(loc)))
roots = TDF_LabelSequence(); st.GetFreeShapes(roots)
for i in range(1, roots.Length() + 1): walk(roots.Value(i), TopLoc_Location())

t = gp_Trsf(); t.SetMirror(gp_Ax2(gp_Pnt(c, 0, 0), gp_Dir(1, 0, 0)))
out, ot = new_doc()
asm = ot.NewShape(); TDataStd_Name.Set_s(asm, TCollection_ExtendedString(top))
for n, s in leaves:
    part = ot.AddShape(BRepBuilderAPI_Transform(s, t, True).Shape(), False)
    TDataStd_Name.Set_s(part, TCollection_ExtendedString(n))
    ot.AddComponent(asm, part, TopLoc_Location())
# under a root, as in Festo Korea's files: the drawing takes the parts under the file's root (combo.ts importPart)
root = ot.NewShape(); TDataStd_Name.Set_s(root, TCollection_ExtendedString(top + '_ROOT'))
ot.AddComponent(root, asm, TopLoc_Location())
ot.UpdateAssemblies()
Interface_Static.SetCVal_s("write.step.schema", "AP214IS")
w = STEPCAFControl_Writer(); w.SetNameMode(True)
assert w.Transfer(out, STEPControl_AsIs) and w.Write(dst) == 1
print(len(leaves), "parts:", sorted(set(n for n, _ in leaves)))
