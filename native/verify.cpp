// Pair verifier. Keep the streaming display reader and binary unchanged.
// Use the same non-file input, limits, external-reference check and XCAF traversal.
#define main streamingReaderMain
#include "reader.cpp"
#undef main
#include <BRepExtrema_DistShapeShape.hxx>
#include <BRepAlgoAPI_Section.hxx>
#include <BRepBndLib.hxx>
#include <BRep_Builder.hxx>
#include <Bnd_Box.hxx>
#include <gp_Pnt.hxx>

namespace ch {
namespace paircheck {
struct Member {
  int ordinal=-1,index=-1;
  TopLoc_Location world;
  TopoDS_Shape shape,surface;
  Bnd_Box box;
  int count=0;
  double tolerance=0,volume=0,area=0;
  Member(int i):ordinal(i){}
  void prepare(const Assembly& a, int maxFaces=5000) {
    require(index>=0&&size_t(index)<a.bodies.size(),"MEMBER");
    const auto& b=a.bodies[index];
    require(b.inputFaces>0&&b.inputFaces<=maxFaces,"LIMIT");
    shape=b.shape.Moved(world);
    require(!shape.IsNull()&&BRepCheck_Analyzer(shape,true).IsValid(),"INVALID");
    BRep_Builder builder;TopoDS_Compound faces;builder.MakeCompound(faces);
    for(TopExp_Explorer it(shape,TopAbs_FACE);it.More();it.Next()){
      builder.Add(faces,it.Current());count++;
      tolerance=max(tolerance,BRep_Tool::Tolerance(TopoDS::Face(it.Current())));
    }
    require(count==b.inputFaces,"MEMBER");
    surface=faces;
    for(TopExp_Explorer it(shape,TopAbs_EDGE);it.More();it.Next())
      tolerance=max(tolerance,BRep_Tool::Tolerance(TopoDS::Edge(it.Current())));
    for(TopExp_Explorer it(shape,TopAbs_VERTEX);it.More();it.Next())
      tolerance=max(tolerance,BRep_Tool::Tolerance(TopoDS::Vertex(it.Current())));
    require(isfinite(tolerance)&&tolerance>=0,"INVALID");
    BRepBndLib::AddOptimal(shape,box,false,false);
    require(!box.IsVoid()&&!box.IsOpen(),"INVALID");
    if(shape.ShapeType()==TopAbs_SOLID){
      GProp_GProps q;
      double err=BRepGProp::VolumeProperties(shape,q,1.e-6,true,false);
      double v=q.Mass();
      if(isfinite(v)&&isfinite(err)&&err>=0&&err<=.001&&v>0)volume=v;
    }
    GProp_GProps ar;
    const auto err=BRepGProp::SurfaceProperties(shape,ar,1.e-6,false);
    if(isfinite(ar.Mass())&&ar.Mass()>0&&isfinite(err)&&err>=0&&err<=.001)area=ar.Mass();
  }
  void describe(const Assembly& a,ostringstream& s)const{
    const auto& m=world.Transformation();const auto& b=a.bodies[index];
    s<<"{\"id\":"<<ordinal<<",\"prototype\":"<<index<<",\"name\":"<<quote(b.name)
     <<",\"solid\":"<<(shape.ShapeType()==TopAbs_SOLID?"true":"false")
     <<",\"faces\":"<<count<<",\"volume\":"<<volume<<",\"area\":"<<area
     <<",\"tolerance\":"<<tolerance<<",\"matrix\":[";
    for(int c=1;c<=4;c++)for(int r=1;r<=4;r++){
      if(c>1||r>1)s<<',';
      s<<(r<4?m.Value(r,c):c<4?0.:1.);
    }
    double t[6];box.Get(t[0],t[1],t[2],t[3],t[4],t[5]);
    s<<"],\"box\":[";
    for(int i=0;i<6;i++){if(i)s<<',';s<<t[i];}
    s<<"]}";
  }
};
void point(ostringstream& s,const gp_Pnt& q){
  s<<"["<<q.X()<<","<<q.Y()<<","<<q.Z()<<"]";
}
string solve(const vector<int>& ids,bool properties) {
  require((properties?(ids.size()>0&&ids.size()<=32):ids.size()==2),"MEMBER");
  vector<Member> members;
  unordered_map<int,size_t> selected;
  for(int id:ids){
    require(id>=0&&id<int(limitNodes)&&selected.emplace(id,members.size()).second,"MEMBER");
    members.emplace_back(id);
  }
  Message::DefaultMessenger()->ChangePrinters().Clear();
  threads=2;full=true;OSD_ThreadPool::DefaultPool(threads);
  Inventory info;Assembly a;
  {
    Input input;istream source(&input);
    STEPCAFControl_Reader reader;
    reader.SetColorMode(true);reader.SetNameMode(true);reader.SetMatMode(true);
    reader.SetLayerMode(false);reader.SetGDTMode(false);reader.SetViewMode(false);
    reader.SetPropsMode(true);reader.SetMetaMode(false);reader.SetProductMetaMode(false);
    reader.SetSHUOMode(false);
    auto status=reader.ReadStream("drawing.stp",source);
    input.finish();require(status==IFSelect_RetDone,"READ");
    info=inspect(reader.ChangeReader());
    Handle(TDocStd_Document) doc=new TDocStd_Document("BinXCAF");
    require(reader.Transfer(doc),"TRANSFER");
    a.extract(doc);a.unique.Clear();
  }

  int count=0;
  const auto walk=[&](auto&& self,const Node& node,TopLoc_Location parent)->void{
    if(!node.loc.IsIdentity())parent=parent*node.loc;
    for(int id:node.bindings){
      const auto wanted=selected.find(count);
      if(wanted!=selected.end()){
        auto& dest=members[wanted->second];dest.index=id;dest.world=parent;
      }
      ++count;
    }
    for(const auto& child:node.children)self(self,child,parent);
  };
  walk(walk,a.root,TopLoc_Location{});
  if(properties){
    int available=20000;
    ostringstream s;s<<setprecision(16);
    s<<"{\"version\":1,\"count\":"<<count<<",\"unique\":"<<a.bodies.size()
     <<",\"declared\":"<<info.faces<<",\"items\":[";
    for(size_t i=0;i<members.size();++i){
      auto& m=members[i];
      require(m.index>=0&&size_t(m.index)<a.bodies.size(),"MEMBER");
      available-=a.bodies[m.index].inputFaces;
      require(available>=0,"LIMIT");
      m.prepare(a,10000);
      require(m.area>0&&(m.shape.ShapeType()!=TopAbs_SOLID||m.volume>0),"INVALID");
      if(i)s<<',';
      m.describe(a,s);
    }
    s<<"],\"ms\":"<<elapsed()<<"}";
    return s.str();
  }
  auto& one=members[0];auto& two=members[1];
  one.prepare(a);two.prepare(a);
  require(int64_t(one.count)*two.count<=2500000,"LIMIT");
  // Distance between face compounds, not a solid/solid containment test.
  // A wholly enclosed component can have a positive separation from its shell.
  gp_Pnt pa,pb;
  bool intersection=false;
  if(!one.box.IsOut(two.box)){
    BRepAlgoAPI_Section inter(one.shape,two.shape,false);
    inter.SetNonDestructive(true);inter.SetRunParallel(false);
    inter.Build();require(inter.IsDone()&&!inter.HasErrors(),"SECTION");
    TopExp_Explorer it(inter.Shape(),TopAbs_VERTEX);
    if(it.More()){
      pa=pb=BRep_Tool::Pnt(TopoDS::Vertex(it.Current()));
      intersection=true;
    }else{
      TopExp_Explorer edge(inter.Shape(),TopAbs_EDGE);
      require(!edge.More(),"SECTION");
    }
  }
  double distance=0;
  if(!intersection){
    BRepExtrema_DistShapeShape d(one.surface,two.surface);
    require(d.IsDone()&&d.NbSolution()>0&&!d.InnerSolution(),"SOLVE");
    distance=d.Value();pa=d.PointOnShape1(1);pb=d.PointOnShape2(1);
  }
  require(isfinite(distance)&&distance>=0&&abs(pa.Distance(pb)-distance)<1.e-5,"SOLVE");
  ostringstream s;s<<setprecision(16);
  s<<"{\"version\":1,\"count\":"<<count<<",\"unique\":"<<a.bodies.size()
   <<",\"declared\":"<<info.faces<<",\"ms\":"<<elapsed()
   <<",\"distance\":"<<distance<<",\"intersection\":"<<(intersection?"true":"false")
   <<",\"a\":";one.describe(a,s);s<<",\"b\":";two.describe(a,s);
  s<<",\"pointA\":";point(s,pa);s<<",\"pointB\":";point(s,pb);s<<"}";
  return s.str();
}
int execute(int argc,char** argv){
  setupStreams();
  try{
    const bool properties=argc>1&&string(argv[1])=="--properties";
    require(properties?(argc>=3&&argc<=34):argc==3,"MEMBER");
    auto number=[](const string& t){
      require(!t.empty()&&t.size()<=6&&t.find_first_not_of("0123456789")==string::npos,"MEMBER");
      return stoi(t);
    };
    vector<int> ids;
    for(int i=properties?2:1;i<argc;i++)ids.push_back(number(argv[i]));
    auto answer=solve(ids,properties);
    require(answer.size()<65536,"LIMIT");
    raw(answer.data(),answer.size());fflush(stream);
    return 0;
  }catch(const Failure& e){const auto txt="{\"error\":"+quote(e.code)+"}";raw(txt.data(),txt.size());}
   catch(...){string txt="{\"error\":\"KERNEL\"}";raw(txt.data(),txt.size());}
  fflush(stream);return 1;
}
}
}
int main(int argc,char** argv){return ch::paircheck::execute(argc,argv);}

