// Caiheng 3D STEP helper. A single job, byte streams only. No source or output paths.
// Build against OCCT 7.9.3 using the supplied scripts. The reader is a separate process.
#include <algorithm>
#include <atomic>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#include <exception>
#include <functional>
#include <iomanip>
#include <iostream>
#include <limits>
#include <map>
#include <numeric>
#include <sstream>
#include <stdexcept>
#include <string>
#include <thread>
#include <unordered_map>
#include <unordered_set>
#include <utility>
#include <vector>
#ifdef _WIN32
#include <fcntl.h>
#include <io.h>
#else
#include <unistd.h>
#endif

#include <BRepAdaptor_Curve.hxx>
#include <BRepBuilderAPI_Copy.hxx>
#include <BRepCheck_Analyzer.hxx>
#include <BRepGProp.hxx>
#include <BRepGProp_Vinert.hxx>
#include <BRepGProp_Domain.hxx>
#include <BRepGProp_Face.hxx>
#include <BRepMesh_IncrementalMesh.hxx>
#include <BRepMesh_Context.hxx>
#include <BRepMesh_DelabellaMeshAlgoFactory.hxx>
#include <BRepMesh_MeshAlgoFactory.hxx>
#include <BRepMesh_FaceDiscret.hxx>
#include <IMeshData_Face.hxx>
#include <XCAFDoc_Volume.hxx>
#include <XCAFDoc_Area.hxx>
#include <BRepTools.hxx>
#include <BRep_Builder.hxx>
#include <BRep_Tool.hxx>
#include <GCPnts_TangentialDeflection.hxx>
#include <GProp_GProps.hxx>
#include <Message.hxx>
#include <Message_Messenger.hxx>
#include <OSD_ThreadPool.hxx>
#include <Quantity_Color.hxx>
#include <STEPCAFControl_Reader.hxx>
#include <STEPConstruct_ExternRefs.hxx>
#include <STEPControl_Reader.hxx>
#include <StepBasic_SiUnit.hxx>
#include <StepBasic_UncertaintyMeasureWithUnit.hxx>
#include <StepData_StepModel.hxx>
#include <StepShape_FaceSurface.hxx>
#include <StepRepr_NextAssemblyUsageOccurrence.hxx>
#include <StepShape_ClosedShell.hxx>
#include <StepShape_ManifoldSolidBrep.hxx>
#include <StepShape_OpenShell.hxx>
#include <StepShape_ShellBasedSurfaceModel.hxx>
#include <TDataStd_Name.hxx>
#include <TDataStd_TreeNode.hxx>
#include <TDocStd_Document.hxx>
#include <TopoDS_Vertex.hxx>
#include <TopExp.hxx>
#include <TopExp_Explorer.hxx>
#include <TopTools_IndexedMapOfShape.hxx>
#include <TopoDS.hxx>
#include <TopoDS_Compound.hxx>
#include <TopoDS_Iterator.hxx>
#include <XCAFDoc.hxx>
#include <XCAFDoc_ColorTool.hxx>
#include <XCAFDoc_DocumentTool.hxx>
#include <XCAFDoc_MaterialTool.hxx>
#include <XCAFDoc_ShapeTool.hxx>
#include <XSAlgo_ShapeProcessor.hxx>
#include <XSControl_WorkSession.hxx>

namespace ch {
using namespace std;
using Clock = chrono::steady_clock;
const auto start = Clock::now();
static_assert(sizeof(float)==4 && sizeof(uint32_t)==4);
constexpr size_t limitInput = 640ull << 20;
constexpr size_t limitPayload = 512ull << 20;
constexpr size_t limitWire = 48ull << 20;
constexpr size_t limitNodes = 120000;
constexpr size_t limitGeometry = 80000;
constexpr size_t limitFaces = 750000;

struct Failure { string code; };
void require(bool condition, const char* code) { if(!condition) throw Failure{code}; }
double elapsed() { return chrono::duration<double,milli>(Clock::now()-start).count(); }
string quote(const string& s) {
  string out="\"";
  const char* digits="0123456789abcdef";
  for(unsigned char c : s) {
    if(c=='"' || c=='\\') { out+='\\'; out+=static_cast<char>(c); }
    else if(c<32) { out+="\\u00"; out+=digits[c>>4]; out+=digits[c&15]; }
    else out+=static_cast<char>(c);
  }
  return out+'"';
}
string labelName(const TDF_Label& label) {
  Handle(TDataStd_Name) attr;
  if(!label.FindAttribute(TDataStd_Name::GetID(),attr)) return {};
  const auto& s=attr->Get();
  if(s.IsEmpty() || s.Length()>4096) return {};
  string out(static_cast<size_t>(s.LengthOfCString())+1,'\0');
  char* buffer=out.data(); s.ToUTF8CString(buffer); out.resize(strlen(buffer));
  return out;
}
// The original stdout descriptor is reserved for the binary stream. OCCT, including
// accidental diagnostic output from a library build, cannot interleave it with frames.
FILE* stream=nullptr;
void setupStreams() {
#ifdef _WIN32
  _setmode(_fileno(stdin), _O_BINARY);
  _setmode(_fileno(stdout), _O_BINARY);
  stream=_fdopen(_dup(_fileno(stdout)),"wb");
  _dup2(_fileno(stderr),_fileno(stdout));
#else
  stream=fdopen(dup(STDOUT_FILENO),"wb");
  dup2(STDERR_FILENO,STDOUT_FILENO);
#endif
  if(!stream) std::_Exit(2);
}
void raw(const void* ptr,size_t bytes) {
  if(bytes && fwrite(ptr,1,bytes,stream)!=bytes) std::_Exit(3);
}
void header(uint32_t kind,size_t bytes) {
  require(bytes<=limitPayload,"LIMIT");
  uint32_t h[3]={0x32534843u,kind,static_cast<uint32_t>(bytes)};
  raw(h,sizeof(h));
}
void frame(uint32_t kind,const string& text) {
  header(kind,text.size());raw(text.data(),text.size());fflush(stream);
}
void stage(const char* name,const string& extra="") {
  frame(1,"{\"phase\":"+quote(name)+",\"ms\":"+to_string(elapsed())+extra+"}");
}
// Read bounded chunks directly from stdin. A drawing never needs to be
// anonymously spooled to disk or held alongside the full STEP model.
struct Input final : std::streambuf {
  vector<char> block=vector<char>(128*1024);
  size_t total=0,tailPos=0;
  bool eofReached=false,complete=false,overflow=false;
  int_type underflow() override {
    if(gptr()&&gptr()<egptr())return traits_type::to_int_type(*gptr());
    if(eofReached)return traits_type::eof();
    auto n=fread(block.data(),1,block.size(),stdin);
    total+=n;
    if(total>limitInput)overflow=true;
    if(!n||overflow){eofReached=true;return traits_type::eof();}
    // Catch incomplete copies even if the CAD reader can salvage a prefix.
    if(!complete){
      const char marker[]="END-ISO-10303-21;";
      for(size_t i=0;i<n;i++){
        const unsigned char b=block[i];
        if(b<=32)continue;
        if(b==marker[tailPos])tailPos++;
        else tailPos=(b=='E');
        if(tailPos==sizeof(marker)-1){complete=true;break;}
      }
    }
    setg(block.data(),block.data(),block.data()+n);
    return traits_type::to_int_type(block.front());
  }
  Input(){
    underflow();
    require(total>32 && !ferror(stdin),"EMPTY");
    const string first(block.data(),min<size_t>(2048,total));
    require(first.find("ISO-10303-21")!=string::npos,"FORMAT");
  }
  void finish(){
    // A scanner can stop at END-ISO before reading trailing bytes.
    while(!eofReached){setg(nullptr,nullptr,nullptr);underflow();}
    require(!overflow,"LIMIT");
    require(!ferror(stdin)&&complete,"FORMAT");
  }
};
int threads=1;
bool early=false,fine=false, preview=false, full=false, robust=false;
template<class F> void parallel(int count,F job) {
  if(count<=1 || threads==1){for(int i=0;i<count;i++)job(i);return;}
  atomic<int> cursor{0};
  auto run=[&](){
    for(int i;(i=cursor.fetch_add(1))<count;) job(i);
  };
  vector<thread> pool;
  try { for(int i=1;i<min(count,threads);i++)pool.emplace_back(run); } catch(...) {}
  run();for(auto& t:pool)t.join();
}
struct Inventory {
  int solid=0,open=0,closed=0,surfaces=0,assembly=0;
  int faces=0;
  double precision=0;
  bool metric=false;
  bool canSplit=false;
};
Inventory inspect(STEPControl_Reader& r) {
  auto model=r.StepModel(); require(!model.IsNull(),"READ");
  require(model->NbEntities()<=12500000,"LIMIT");
  // XDE can follow external documents. Reject those records *before* any transfer.
  STEPConstruct_ExternRefs links(r.WS());links.LoadExternRefs();
  require(links.NbExternRefs()==0,"EXTERNAL");
  Inventory info;
  TColStd_SequenceOfAsciiString lengths,angles,solidAngles;
  r.FileUnits(lengths,angles,solidAngles);
  info.metric=!lengths.IsEmpty();
  for(int i=1;i<=lengths.Length();i++){
    auto unit=lengths.Value(i); unit.LowerCase();
    if(unit!="millimetre" && unit!="millimeter" && unit!="mm")info.metric=false;
  }
  bool uniform=true;
  for(int i=1;i<=model->NbEntities();i++) {
    const auto& e=model->Value(i);
    if(e.IsNull()) continue;
    if(e->IsKind(STANDARD_TYPE(StepShape_FaceSurface)))info.faces++;
    else if(e->IsKind(STANDARD_TYPE(StepShape_ManifoldSolidBrep)))info.solid++;
    else if(e->IsKind(STANDARD_TYPE(StepShape_OpenShell)))info.open++;
    else if(e->IsKind(STANDARD_TYPE(StepShape_ClosedShell)))info.closed++;
    else if(e->IsKind(STANDARD_TYPE(StepShape_ShellBasedSurfaceModel)))info.surfaces++;
    else if(e->IsKind(STANDARD_TYPE(StepRepr_NextAssemblyUsageOccurrence)))info.assembly++;
    if(!e->IsKind(STANDARD_TYPE(StepBasic_UncertaintyMeasureWithUnit)))continue;
    auto u=Handle(StepBasic_UncertaintyMeasureWithUnit)::DownCast(e);
    auto unit=Handle(StepBasic_SiUnit)::DownCast(u->UnitComponent().Value());
    if(unit.IsNull() || !unit->HasPrefix() || unit->Prefix()!=StepBasic_spMilli ||
       unit->Name()!=StepBasic_sunMetre){uniform=false;continue;}
    double v=u->ValueComponent();
    if(!(v>=1e-7 && v<=0.1) || (info.precision>0 && info.precision!=v)) uniform=false;
    else info.precision=v;
  }
  require(info.faces<=int(limitFaces),"LIMIT");
  info.canSplit=uniform && info.metric && info.precision>0 && info.faces>=500 && !full;
  if(!uniform || !info.metric)info.precision=0;
  return info;
}
struct Node {
  string name;
  TopLoc_Location loc;
  vector<int> bindings;
  vector<Node> children;
  string color;
};
string colorOf(const TDF_Label& label) {
  Quantity_Color c;
  if(!XCAFDoc_ColorTool::GetColor(label,XCAFDoc_ColorSurf,c) &&
     !XCAFDoc_ColorTool::GetColor(label,XCAFDoc_ColorGen,c))return {};
  return "["+to_string(c.Red())+","+to_string(c.Green())+","+to_string(c.Blue())+"]";
}
string materialOf(const TDF_Label& label) {
  Handle(TDataStd_TreeNode) node;
  if(!label.FindAttribute(XCAFDoc::MaterialRefGUID(),node)||!node->HasFather())return {};
  Handle(TCollection_HAsciiString) name,description,densName,densType;
  double density=0;
  if(!XCAFDoc_MaterialTool::GetMaterial(node->Father()->Label(),name,description,density,densName,densType) ||
      name.IsNull() || name->Length()>512)return {};
  // A source label is evidence to check, never an automatic density or price selection.
  return name->ToCString();
}
struct Body {
  TopoDS_Shape shape;
  string name,color,material;
  int inputFaces=0,faces=0,missing=0,remap=-1;
  int weight=0;
  bool fast=false,fixed=false,retried=false,failed=false,closed=false;
  double volume=0,err=0,recorded=0,recordedArea=0;
  vector<float> xyz;
  vector<uint32_t> indices;
};
struct Assembly {
  Node root;
  TopTools_IndexedMapOfShape unique;
  vector<Body> bodies;
  int nodes=0, links=0, emptyNodes=0,sourceFaces=0;
  void visit(const TDF_Label& occurrence,Node& node, int depth){
    require(depth<96 && ++nodes<=int(limitNodes),"LIMIT");
    TDF_Label label=occurrence;
    TDF_Label referred;
    if(XCAFDoc_ShapeTool::GetReferredShape(occurrence,referred)){
      node.loc=XCAFDoc_ShapeTool::GetLocation(occurrence);
      label=referred;
      node.color=colorOf(occurrence);
    }
    node.name=labelName(label);
    if(node.name.empty())node.name=labelName(occurrence);
    TDF_LabelSequence seq;
    if(XCAFDoc_ShapeTool::IsAssembly(label)){
      XCAFDoc_ShapeTool::GetComponents(label,seq,false);
      require(seq.Length()<=int(limitNodes)-nodes,"LIMIT");
      node.children.resize(seq.Length());
      for(int i=1;i<=seq.Length();i++)visit(seq.Value(i),node.children[i-1],depth+1);
      if(seq.IsEmpty())emptyNodes++;
      return;
    }
    TopoDS_Shape shape=XCAFDoc_ShapeTool::GetShape(label);
    if(shape.IsNull()){emptyNodes++;return;}
    const auto color=colorOf(label),mat=materialOf(label);
    auto bind=[&](const TopoDS_Shape& part){
      require(++links<=int(limitNodes),"LIMIT");
      int id=unique.Add(part)-1;
      require(id<int(limitGeometry),"LIMIT");
      if(id==int(bodies.size())){
        Body b;b.shape=part;b.color=color;b.material=mat;b.name=node.name;
        for(TopExp_Explorer f(part,TopAbs_FACE);f.More();f.Next()){
          b.inputFaces++;
          auto loops=f.Current().NbChildren();
          b.weight+=1+min(4096,loops);
          if(loops>=64)b.fast=true;
        }
        sourceFaces+=b.inputFaces;
        require(sourceFaces<=int(limitFaces),"LIMIT");
        bodies.push_back(std::move(b));
      }
      node.bindings.push_back(id);
    };
    for(TopExp_Explorer e(shape,TopAbs_SOLID);e.More();e.Next())bind(e.Current());
    for(TopExp_Explorer e(shape,TopAbs_SHELL,TopAbs_SOLID);e.More();e.Next())bind(e.Current());
    for(TopExp_Explorer e(shape,TopAbs_FACE,TopAbs_SHELL);e.More();e.Next())bind(e.Current());
    // A product validation property is for the complete definition. Never copy an
    // assembly total to each member or attribute a multi-body amount to a solid.
    if(node.bindings.size()==1){
      auto& body=bodies[node.bindings[0]];
      double value=0;
      if(body.shape.ShapeType()==TopAbs_SOLID){
        if(XCAFDoc_Volume::Get(label,value)&&isfinite(value)&&value>0)body.recorded=value;
        if(XCAFDoc_Area::Get(label,value)&&isfinite(value)&&value>0)body.recordedArea=value;
      }
    }
    if(node.bindings.empty())emptyNodes++;
  }
  void extract(const Handle(TDocStd_Document)& doc){
    auto tool=XCAFDoc_DocumentTool::ShapeTool(doc->Main());
    TDF_LabelSequence roots; tool->GetFreeShapes(roots);
    require(roots.Length()<=int(limitNodes),"LIMIT");
    root.children.resize(roots.Length());
    for(int i=1;i<=roots.Length();i++) visit(roots.Value(i),root.children[i-1],0);
    require(!bodies.empty(),"NO_FACES");
  }
  void tree(ostringstream& s,const Node& node)const{
    s<<"{\"name\":"<<quote(node.name);
    if(!node.color.empty())s<<",\"color\":"<<node.color;
    if(!node.loc.IsIdentity()){
      const auto& m=node.loc.Transformation();
      s<<",\"matrix\":[";
      for(int c=1;c<=4;c++)for(int r=1;r<=4;r++){
        double x=r<=3?m.Value(r,c):c==4?1.:0.;
        require(isfinite(x)&&abs(x)<1e10,"PLACEMENT");
        if(r>1||c>1)s<<',';
        s<<x;
      }
      s<<']';
    }
    s<<",\"meshes\":[";
    int count=0;
    for(int id:node.bindings){
      int key=bodies[id].remap;
      if(key<0)continue;
      if(count++)s<<',';
      s<<key;
    }
    s<<"],\"children\":[";
    count=0;
    for(const auto& child:node.children){if(count++)s<<',';tree(s,child);}
    s<<"]}";
  }
};
// Preview duplicate-heavy assemblies by sampling prototype edges once.
// XCAF location chains are applied for every instance. The optional line
// budget does not affect any measurement, face mesh or integral.
struct Sketch {
  vector<float> data;
  int ok=0,bad=0;
};
void sampleEdges(const TopoDS_Shape& shape,Sketch& sketch,int stride,double angle,double tolerance) {
  if(shape.IsNull())return;
  TopTools_IndexedMapOfShape edges;TopExp::MapShapes(shape,TopAbs_EDGE,edges);
  auto& out=sketch.data;
  out.reserve(min(limitWire/4,size_t(edges.Extent()/stride+1)*24));
  const auto pt=[&](const gp_Pnt& p){
    require(isfinite(p.X()) && isfinite(p.Y()) && isfinite(p.Z()) &&
        max({abs(p.X()),abs(p.Y()),abs(p.Z())})<1e9,"WIRE");
    out.push_back(float(p.X()));out.push_back(float(p.Y()));out.push_back(float(p.Z()));
  };
  // Preserve at least one incident edge at each extreme vertex when
  // thinning a repeated prototype. Never add chords or bounding boxes.
  int keep[6]={};double ext[6]={-1e99,-1e99,-1e99,-1e99,-1e99,-1e99};
  if(stride>1){
    for(int i=1;i<=edges.Extent();i++) {
      const auto edge=TopoDS::Edge(edges(i));
      if(BRep_Tool::Degenerated(edge))continue;
      for(TopExp_Explorer e(edge,TopAbs_VERTEX);e.More();e.Next()){
        const auto v=BRep_Tool::Pnt(TopoDS::Vertex(e.Current()));
        for(int c=0;c<6;c++){
          double value=v.Coord(1+c%3)*(c<3?-1:1);
          if(value>ext[c]){ext[c]=value;keep[c]=i;}
        }
      }
    }
  }
  for(int i=1;i<=edges.Extent();i++) {
    const auto edge=TopoDS::Edge(edges(i));
    if(BRep_Tool::Degenerated(edge))continue;
    if((i-1)%stride && std::find(keep,keep+6,i)==keep+6){sketch.bad++;continue;}
    auto last=out.size();
    try {
      BRepAdaptor_Curve c(edge);
      double a=c.FirstParameter(), b=c.LastParameter();
      if(!isfinite(a)||!isfinite(b)||b-a<1e-14||b-a>1e12){sketch.bad++;continue;}
      if(c.GetType()==GeomAbs_Line){pt(c.Value(a));pt(c.Value(b));}
      else {
        GCPnts_TangentialDeflection d(c,a,b,angle,tolerance,2,1e-6,.001);
        int n=d.NbPoints();
        if(n<2 || n>32768){sketch.bad++;continue;}
        for(int k=1;k<n;k++){pt(d.Value(k));pt(d.Value(k+1));}
      }
      sketch.ok++;
    }catch(...){out.resize(last);sketch.bad++;}
    if(out.size()*4>limitWire){out.clear();sketch.ok=0;return;}
  }
}
void sendSketch(const Sketch& s,bool light){
  const auto& out=s.data;
  if(out.empty() || out.size()*4>limitWire)return;
  stage("wire",",\"edges\":"+to_string(s.ok)+",\"omitted\":"+to_string(s.bad)+",\"light\":"+(light?"true":"false"));
  header(2,out.size()*4); raw(out.data(),out.size()*4); fflush(stream);
}
void wire(const TopoDS_Shape& shape){
  if(!preview || shape.IsNull())return;
  // Count only up to the preview limit; never build an unbounded map for a
  // deeply repeated mixed-unit assembly.
  size_t refs=0;
  for(TopExp_Explorer e(shape,TopAbs_EDGE);e.More();e.Next())if(++refs>1100000)return;
  Sketch lines;sampleEdges(shape,lines,1,.22,.08);
  if(lines.bad<=lines.ok/10)sendSketch(lines,false);
}
void placedWire(const Assembly& a){
  if(!preview)return;
  vector<vector<gp_Trsf>> locations(a.bodies.size());
  const auto visit=[&](auto&& self,const Node& node,gp_Trsf parent)->void {
    if(!node.loc.IsIdentity())parent.Multiply(node.loc.Transformation());
    for(int id:node.bindings)locations[id].push_back(parent);
    for(const auto& child:node.children)self(self,child,parent);
  };
  visit(visit,a.root,gp_Trsf{});
  size_t faces=0;
  for(size_t i=0;i<a.bodies.size();i++)faces+=size_t(a.bodies[i].inputFaces)*locations[i].size();
  const int stride=int(min<size_t>(4096,max<size_t>(1,(faces+63999)/64000)));
  const bool light=faces>=70000;
  Sketch final;
  for(size_t i=0;i<a.bodies.size();i++){
    Sketch s;
    sampleEdges(a.bodies[i].shape,s,stride,light?.48:.22,light?.24:.08);
    if(s.data.empty()){if(a.bodies[i].inputFaces>0)return;continue;}
    if(s.data.size()>limitWire/4 ||
       locations[i].size()>(limitWire/4-final.data.size())/s.data.size())return;
    for(const auto& tr:locations[i]){
      for(size_t j=0;j<s.data.size();j+=3){
        gp_Pnt p(s.data[j],s.data[j+1],s.data[j+2]);
        p.Transform(tr);
        final.data.push_back(float(p.X()));final.data.push_back(float(p.Y()));final.data.push_back(float(p.Z()));
      }
      final.ok+=s.ok;
      if(s.bad>1000000000-final.bad)final.bad=1000000000;else final.bad+=s.bad;
    }
  }
  sendSketch(final,light||stride!=1);
}


// Healing can mutate subshapes. Repeated instances are stored once. For disjoint
// work we check shared topology by underlying TShape, ignoring location/orientation.
// If two bodies share a vertex, edge, face or shell they run serially as one group.
vector<vector<int>> independent(vector<Body>& bodies){
  int n=int(bodies.size());
  vector<int> parent(n),weights(n);iota(parent.begin(),parent.end(),0);
  auto root=[&](int i){while(i!=parent[i])i=parent[i]=parent[parent[i]];return i;};
  unordered_map<const void*,int> owner;
  for(int i=0;i<n;i++){
    auto add=[&](const TopoDS_Shape& item){
      auto q=owner.emplace(item.TShape().get(),i);
      if(!q.second)parent[root(q.first->second)]=root(i);
    };
    auto& b=bodies[i];add(b.shape);
    for(auto t:{TopAbs_SHELL,TopAbs_FACE,TopAbs_EDGE,TopAbs_VERTEX})
      for(TopExp_Explorer e(b.shape,t);e.More();e.Next())add(e.Current());
  }
  vector<vector<int>> groups(n);
  for(int i=0;i<n;i++){
    int key=root(i);groups[key].push_back(i);weights[key]+=bodies[i].weight;
  }
  groups.erase(remove_if(groups.begin(),groups.end(),[](const auto& g){return g.empty();}),groups.end());
  stable_sort(groups.begin(),groups.end(),[&](const auto& a,const auto& b){
    return weights[root(a.front())]>weights[root(b.front())];
  });
  return groups;
}
void heal(vector<Body>& bodies,const vector<vector<int>>& groups,double precision){
  ShapeProcess::OperationsFlags ops;ops.set(ShapeProcess::Operation::FixShape);
  parallel(int(groups.size()),[&](int k){
    for(int id:groups[k]){
      auto& b=bodies[id];
      try {
        DE_ShapeFixParameters p;
        p.Tolerance3d=precision;
        // Keep the original curves and component order. The quicker display mode
        // skips intersection repairs only on dense faces. Full mode uses the stock
        // STEP/XDE transfer, including the source unit and tolerance contexts.
        if(b.fast && !fine) {
          auto off=DE_ShapeFixParameters::FixMode::NotFix;
          p.FixSelfIntersectionMode=off;
          p.FixIntersectingWiresMode=off;
          p.FixNonAdjacentIntersectingEdgesMode=off;
          p.FixIntersectingEdgesMode=off;
          p.FixSelfIntersectingEdgeMode=off;
          p.FixSplitFaceMode=off;
        }
        XSAlgo_ShapeProcessor process(p);
        auto result=process.ProcessShape(b.shape,ops,Message_ProgressRange());
        if(result.IsNull()){b.failed=true;continue;}
        b.shape=result;b.fixed=true;
      }catch(...){ b.failed=true; }
    }
  });
  for(const auto& b:bodies)require(!b.failed,"FIX");
}
int countMissing(const TopoDS_Shape& part,int& faces){
  int missing=0; faces=0;
  for(TopExp_Explorer e(part,TopAbs_FACE);e.More();e.Next()){
    faces++; TopLoc_Location loc;
    auto tri=BRep_Tool::Triangulation(TopoDS::Face(e.Current()),loc);
    if(tri.IsNull()||tri->NbTriangles()==0||tri->NbNodes()<3)missing++;
  }
  return missing;
}
IMeshTools_Parameters meshParams(double chord,bool inParallel){
  IMeshTools_Parameters p;
  p.Deflection=chord;p.Angle=fine?.16:.32;
  p.MeshAlgo=robust?IMeshTools_MeshAlgoType_Watson:IMeshTools_MeshAlgoType_Delabella;
  p.InParallel=inParallel;
  return p;
}
// Delegate only densely perforated faces to the low-memory triangulator.
// The shared OCCT edge discretization pass still covers the whole assembly.
// This also keeps thin cylinders and ordinary trimmed surfaces on Watson.
class ByFace final: public IMeshTools_MeshAlgo {
  GeomAbs_SurfaceType type;
public:
  explicit ByFace(GeomAbs_SurfaceType t):type(t){}
  void Perform(const IMeshData::IFaceHandle& face,const IMeshTools_Parameters& p,const Message_ProgressRange& progress) override {
    Handle(IMeshTools_MeshAlgo) algo;
    // Steep conical trims can leave gaps on an otherwise closed STEP body.
    // Use the original triangulator on cones, cylinders and other periodic faces.
    if(face->WiresNb()>=64 && (type==GeomAbs_Plane || type==GeomAbs_BSplineSurface))algo=BRepMesh_DelabellaMeshAlgoFactory().GetAlgo(type,p);
    else algo=BRepMesh_MeshAlgoFactory().GetAlgo(type,p);
    if(!algo.IsNull())algo->Perform(face,p,progress);
  }
};
class ChooseByFace final: public IMeshTools_MeshAlgoFactory {
public:
  Handle(IMeshTools_MeshAlgo) GetAlgo(const GeomAbs_SurfaceType type,const IMeshTools_Parameters&)const override {
    return new ByFace(type);
  }
};
void tessellate(vector<Body>& bodies,const vector<vector<int>>& groups,double chord){
  TopoDS_Compound compound;BRep_Builder builder;builder.MakeCompound(compound);
  auto generate=[&]{
  if(!compound.NbChildren())return;
  BRepMesh_IncrementalMesh mesher;
  mesher.SetShape(compound);
  mesher.ChangeParameters()=meshParams(chord,true);
  if(robust)mesher.Perform();
  else {
    Handle(BRepMesh_Context) ctx=new BRepMesh_Context(IMeshTools_MeshAlgoType_Watson);
    ctx->SetFaceDiscret(new BRepMesh_FaceDiscret(new ChooseByFace));
    mesher.Perform(ctx);
  }
  };
  // Keep all edge/face owners together even when flushing the mesh context.
  // A single large solid is never divided. Releasing each short-lived context
  // also releases adjacency and sampling data before processing the next set.
  int total=0;
  for(const auto& b:bodies)total+=b.inputFaces;
  if(total<6000||groups.size()<2||full||robust){
    for(auto& b:bodies)builder.Add(compound,b.shape);
  }else{
    const int budget=fine?1200:2400;
    int n=0;
    for(const auto& group:groups){
      int weight=0;
      for(int id:group)weight+=bodies[id].inputFaces;
      if(n>0&&n+weight>budget){
        generate();builder.MakeCompound(compound);n=0;
      }
      for(int id:group)builder.Add(compound,bodies[id].shape);
      n+=weight;
    }
  }
  generate();
  int partial=0;
  for(auto& b:bodies){
    b.missing=countMissing(b.shape,b.faces);if(b.missing)partial++;
  }
  if(!partial)return;
  stage("retry",",\"bodies\":"+to_string(partial));
  // Retry just the missing trimmed faces with the other triangulator. The edges
  // retain the initial sampling tolerance and adjacent faces are left in place.
  if(!robust){
    IMeshTools_Parameters retry=meshParams(chord,true);
    retry.MeshAlgo=IMeshTools_MeshAlgoType_Watson;
    retry.AllowQualityDecrease=true;
    TopoDS_Compound patch;builder.MakeCompound(patch);
    for(const auto& b:bodies)if(b.missing && b.faces>=2){
      for(TopExp_Explorer e(b.shape,TopAbs_FACE);e.More();e.Next()){
        TopLoc_Location loc;
        auto tri=BRep_Tool::Triangulation(TopoDS::Face(e.Current()),loc);
        if(tri.IsNull()||tri->NbTriangles()==0||tri->NbNodes()<3)builder.Add(patch,e.Current());
      }
    }
    if(patch.NbChildren()){
      BRepMesh_IncrementalMesh recovery(patch,retry);
      for(auto& b:bodies)if(b.missing){
        int previous=b.missing;
        b.missing=countMissing(b.shape,b.faces);
        b.retried=b.missing<previous;
      }
    }
  }
  // Re-mesh a copy of an independent small body. Keep prior, valid triangulations
  // unless the alternative really fixes more faces. Do not perturb shared edges.
  for(const auto& group:groups){
    if(group.size()!=1)continue;
    auto& b=bodies[group.front()];
    if(!b.missing || b.faces>800)continue;
    for(double f:{.6,.4,.25,.16,.10,.05,.025,.01}){
      if(!b.missing || chord*f<.0005)break;
      try{
        BRepBuilderAPI_Copy cp(b.shape,false,false);
        auto copy=cp.Shape();
        auto retry=meshParams(chord*f,false);
        retry.MeshAlgo=IMeshTools_MeshAlgoType_Watson;
        BRepMesh_IncrementalMesh mesh(copy,retry);
        int nf=0,missing=countMissing(copy,nf);
        if(nf==b.faces && missing<b.missing){
          b.missing=missing;b.shape=copy;b.retried=true;
        }
      }catch(...){}
    }
  }
}

void collect(Body& b,size_t& bytes){
  const auto& shape=b.shape;
  for(TopExp_Explorer e(shape,TopAbs_FACE);e.More();e.Next()){
    auto face=TopoDS::Face(e.Current());
    TopLoc_Location loc;
    auto t=BRep_Tool::Triangulation(face,loc);
    if(t.IsNull()||t->NbNodes()<3||!t->NbTriangles())continue;
    bytes+=12*(size_t(t->NbNodes())+size_t(t->NbTriangles()));
    require(bytes<=limitPayload,"LIMIT");
    auto tr=loc.Transformation();
    const bool flip=(face.Orientation()==TopAbs_REVERSED)!=bool(tr.IsNegative());
    uint32_t offset=uint32_t(b.xyz.size()/3);
    for(int i=1;i<=t->NbNodes();i++){
      gp_Pnt p=t->Node(i).Transformed(tr);
      for(int k=1;k<=3;k++){
        auto x=p.Coord(k);
        require(isfinite(x)&&abs(x)<1e10,"COORD");
        b.xyz.push_back(float(x));
      }
    }
    for(int i=1;i<=t->NbTriangles();i++){
      int a,c,d;t->Triangle(i).Get(a,c,d);
      require(min({a,c,d})>0 && max({a,c,d})<=t->NbNodes(),"INDEX");
      if(flip)swap(c,d);
      b.indices.insert(b.indices.end(),{offset+uint32_t(a-1),offset+uint32_t(c-1),offset+uint32_t(d-1)});
    }
  }
}
void integrate(Body& b) {
  if(b.shape.ShapeType()!=TopAbs_SOLID || b.missing || !b.faces || b.faces!=b.inputFaces)return;
  try{
    // Topological validation only. The client independently tests mesh closure,
    // orientation, volume and agreement before using an integral for estimates.
    if(!BRepCheck_Analyzer(b.shape,false).IsValid())return;
    GProp_GProps q;
    double err=BRepGProp::VolumeProperties(b.shape,q,1.e-5,true,false);
    double volume=q.Mass();
    if(isfinite(volume) && volume>0 && isfinite(err) && err>=0){
      b.volume=volume;b.err=err;b.closed=true;
    }
  }catch(...){}
}
// Divide numerical integration across faces of complex solids. Keep each
// shell's common local origin, orientation and summation order. All mutable
// integration state is thread-local. No deflection-dependent mass shortcut.
struct Contribution {
  TopoDS_Face face;
  gp_Pnt anchor;
  double mass=0,error=-1;
};
bool faceIntegral(Body& b) {
  if(b.shape.ShapeType()!=TopAbs_SOLID || b.missing || b.inputFaces!=b.faces)return false;
  try{
    if(!BRepCheck_Analyzer(b.shape,false,true).IsValid())return false;
    vector<Contribution> integrals;
    integrals.reserve(b.faces);
    for(TopExp_Explorer shells(b.shape,TopAbs_SHELL);shells.More();shells.Next()) {
      const auto& shell=shells.Current();
      if(!BRep_Tool::IsClosed(shell))return false;
      int n=0;gp_XYZ sum(0,0,0);
      for(TopExp_Explorer vertices(shell,TopAbs_VERTEX);vertices.More();vertices.Next()){
        sum+=BRep_Tool::Pnt(TopoDS::Vertex(vertices.Current())).XYZ();
        ++n;
      }
      if(!n)return false;
      const gp_Pnt anchor(sum/double(n));
      for(TopExp_Explorer faces(shell,TopAbs_FACE);faces.More();faces.Next()) {
        auto face=TopoDS::Face(faces.Current());
        if(face.Orientation()!=TopAbs_FORWARD&&face.Orientation()!=TopAbs_REVERSED)continue;
        TopLoc_Location placement;
        if(!face.NbChildren()||BRep_Tool::Surface(face,placement).IsNull())return false;
        integrals.push_back(Contribution{face,anchor});
      }
    }
    if(integrals.empty()||integrals.size()!=size_t(b.faces))return false;
    parallel(int(integrals.size()),[&](int i){
      try {
        auto& f=integrals[i];
        BRepGProp_Face surface;surface.Load(f.face);
        BRepGProp_Domain trims;trims.Init(f.face);
        BRepGProp_Vinert value;
        value.SetLocation(f.anchor);
        value.Perform(surface,trims,1.e-5);
        f.mass=value.Mass();
        f.error=value.GetEpsilon();
      }catch(...){}
    });
    double mass=0,error=0;
    for(const auto& c:integrals){
      if(!isfinite(c.error)||c.error<0||!isfinite(c.mass))return false;
      mass+=c.mass;
      error=max(error,c.error);
    }
    if(mass>0 && isfinite(mass)){
      b.volume=mass;b.err=error;b.closed=true;
      return true;
    }
  }catch(...){}
  return false;
}
void sendIntegrals(const vector<Body>& bodies,bool partial){
  ostringstream result;result<<setprecision(16)<<"{\"ms\":"<<elapsed()<<",\"items\":[";
  int count=0;
  for(const auto& b:bodies)if(b.closed && b.remap>=0){
    if(count++)result<<',';
    result<<'['<<b.remap<<','<<b.volume<<','<<b.err<<']';
  }
  result<<"]}";if(!partial||count>0)frame(partial?7:6,result.str());
}
void integrateAll(vector<Body>& bodies,const vector<vector<int>>& groups) {
  // A small screw should not wait on a grille with thousands of holes.
  // Defer only unusually large, independent solids. Never nest thread pools.
  vector<int> postponed;
  if(!full&&!robust&&threads>1){
    for(const auto& group:groups){
      if(group.size()!=1)continue;
      const auto& b=bodies[group[0]];
      if(b.faces>=240&&b.shape.ShapeType()==TopAbs_SOLID&&!b.missing)postponed.push_back(group[0]);
    }
    if(postponed.size()>=size_t(threads))postponed.clear();
  }
  parallel(int(groups.size()),[&](int k){
    for(int id:groups[k]){
      if(find(postponed.begin(),postponed.end(),id)==postponed.end())integrate(bodies[id]);
    }
  });
  if(early&&!postponed.empty())sendIntegrals(bodies,true);
  for(int id:postponed){
    if(!faceIntegral(bodies[id]))integrate(bodies[id]);
  }
  sendIntegrals(bodies,false);
}
void output(Assembly& a,const Inventory& info,bool custom,double chord){
  auto& bodies=a.bodies;
  size_t bytes=0;
  int count=0,retried=0,missing=0,faces=0,dense=0,triangles=0,solids=0,integrated=0;
  for(auto& b:bodies){
    collect(b,bytes);
    missing+=b.missing;faces+=b.faces;
    if(!b.indices.empty()){
      b.remap=count++; triangles+=int(b.indices.size()/3);
      if(b.retried)retried++;
      if(b.fast && custom && !fine)dense++;
      if(b.shape.ShapeType()==TopAbs_SOLID)solids++;
      if(b.closed)integrated++;
    }
  }
  require(count>0,"NO_FACES");
  ostringstream s;s<<setprecision(16);
  s<<"{\"engine\":\"occt79.2\",\"originalCount\":"<<bodies.size()
    <<",\"skipped\":"<<bodies.size()-count<<",\"native\":{"
    <<"\"mode\":"<<quote(custom?"parallel":"standard")<<",\"reader\":\"OCCT 7.9.3\""
    <<",\"precision\":"<<info.precision<<",\"chord\":"<<chord
    <<",\"declaredFaces\":"<<info.faces<<",\"inputFaces\":"<<a.sourceFaces
    <<",\"faces\":"<<faces<<",\"missing\":"<<missing<<",\"emptyNodes\":"<<a.emptyNodes
    <<",\"retried\":"<<retried<<",\"dense\":"<<dense<<",\"triangles\":"<<triangles
    <<",\"solids\":"<<solids<<",\"integrated\":"<<integrated
    <<",\"pending\":true,\"meshAlgo\":"<<quote(robust?"watson":"hybrid")
    <<",\"inventory\":{\"solid\":"<<info.solid<<",\"open\":"<<info.open<<",\"closed\":"<<info.closed
    <<",\"surfaces\":"<<info.surfaces<<",\"assembly\":"<<info.assembly<<"}"
    <<",\"workers\":"<<threads<<",\"ms\":"<<elapsed()<<"},\"root\":";
  a.tree(s,a.root);s<<",\"meshes\":[";
  bool first=true;
  for(const auto& b:bodies){
    if(b.remap<0)continue;
    if(!first)s<<',';
    first=false;
    s<<"{\"name\":"<<quote(b.name)<<",\"xyz\":"<<b.xyz.size()<<",\"index\":"<<b.indices.size();
    if(!b.color.empty())s<<",\"color\":"<<b.color;
    s<<",\"cad\":{\"kind\":"<<quote(b.shape.ShapeType()==TopAbs_SOLID?"solid":"surface")
      <<",\"faces\":"<<b.faces<<",\"missing\":"<<b.missing
      <<",\"original\":"<<b.inputFaces;
    if(!b.material.empty())s<<",\"material\":"<<quote(b.material);
    if(b.recorded>0)s<<",\"recorded\":"<<b.recorded;
    if(b.recordedArea>0)s<<",\"recordedArea\":"<<b.recordedArea;
    if(b.closed)s<<",\"volume\":"<<b.volume<<",\"error\":"<<b.err;
    if(b.retried)s<<",\"retry\":true";
    if(b.fast && custom && !fine)s<<",\"quick\":true";
    s<<"}}";
  }
  s<<"]}";
  auto text=s.str();require(text.size()<=32*1024*1024,"LIMIT");
  frame(3,text);
  header(4,bytes);
  for(const auto& b:bodies)if(b.remap>=0){
    raw(b.xyz.data(),b.xyz.size()*4);raw(b.indices.data(),b.indices.size()*4);
  }
  fflush(stream);
}
void run(){
  Message::DefaultMessenger()->ChangePrinters().Clear();
  OSD_ThreadPool::DefaultPool(threads);
  Inventory info;bool custom=false;Assembly assembly;
  {
  Input input;std::istream source(&input);

  STEPCAFControl_Reader reader;
  reader.SetColorMode(true);reader.SetNameMode(true);reader.SetMatMode(true);
  reader.SetLayerMode(false);reader.SetGDTMode(false);reader.SetViewMode(false);
  reader.SetPropsMode(true);reader.SetMetaMode(false);reader.SetProductMetaMode(false);
  reader.SetSHUOMode(false);
  auto status=reader.ReadStream("drawing.stp",source);
  input.finish();
  stage("read");
  require(status==IFSelect_RetDone,"READ");
  auto& r=reader.ChangeReader();

  info=inspect(r);custom=info.canSplit;
  // A complete compatibility pass keeps both the standard transfer and triangulator.
  // The accelerator is optional and never required to open a STEP.
  robust=robust || full;
  stage("transfer",",\"faces\":"+to_string(info.faces)+",\"custom\":"+(custom?"true":"false"));
  if(custom||preview)r.SetShapeProcessFlags({});
  if(!custom && preview){
    if(r.TransferRoots()>0)wire(r.OneShape());
    r.ClearShapes();r.WS()->InitTransferReader(5);
    ShapeProcess::OperationsFlags ops;ops.set(ShapeProcess::Operation::FixShape);
    r.SetShapeProcessFlags(ops);
    stage("repair");
  }
  Handle(TDocStd_Document) doc=new TDocStd_Document("BinXCAF");
  require(reader.Transfer(doc),"TRANSFER");
  assembly.extract(doc);
  if(custom&&preview){
    // The optional wire preview is independent from the final geometry.
    if(assembly.links>=1000&&size_t(assembly.links)>assembly.bodies.size())placedWire(assembly);
    else wire(r.OneShape());
  }
  assembly.unique.Clear();
  }
  auto& bodies=assembly.bodies;
  const auto groups=independent(bodies);
  if(custom){
    stage("repair",",\"bodies\":"+to_string(bodies.size())+",\"groups\":"+to_string(groups.size()));
    heal(bodies,groups,info.precision);
  }
  stage("mesh");
  const double chord=fine?.025:.10;
  tessellate(bodies,groups,chord);
  stage("pack");
  output(assembly,info,custom,chord);
  // Selection, clipping and measurement are available as soon as the mesh is sent.
  // The last frame carries independent solid integrals, keyed by prototype.
  for(auto& b:bodies){
    vector<float>().swap(b.xyz);vector<uint32_t>().swap(b.indices);
  }
  integrateAll(bodies,groups);

}
}
int main(int argc,char** argv){
  using namespace ch;
  setupStreams();
  try{
    threads=std::max(1,std::min(6,int(std::thread::hardware_concurrency())-1));
    for(int i=1;i<argc;i++){
      std::string flag=argv[i];
      if(flag=="--fine")fine=true;
      else if(flag=="--full")full=true;
      else if(flag=="--robust")robust=true;
      else if(flag=="--early")early=true;
      else if(flag=="--preview")preview=true;
      else if(flag=="--light")threads=std::min(3,threads);
      else if(flag=="--version"){frame(1,"{\"version\":1}");return 0;}
      else throw Failure{"OPTIONS"};
    }
    run();return 0;
  }catch(const Failure& e){frame(5,e.code);}
   catch(const std::bad_alloc&){frame(5,"LIMIT");}
   catch(...){frame(5,"KERNEL");}
  return 1;
}
