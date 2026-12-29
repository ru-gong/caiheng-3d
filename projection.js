import {PerspectiveCamera, OrthographicCamera, Vector3} from './vendor/three/build/three.module.js';

// Keep one camera reference for navigation, ray casting, section snapping
// and all live labels. Use the native Three.js projection for each mode.
export class ViewCamera extends PerspectiveCamera {
  constructor(...args){
    super(...args);
    this.isOrthographicCamera=false;
  }
  get slope(){return Math.tan(this.fov*Math.PI/360)}
  halfHeight(distance){
    return this.isOrthographicCamera?this.top/this.zoom:distance*this.slope;
  }
  setHalfHeight(half){
    this.top=Math.max(1e-10,half);
    this.zoom=1;
    this.updateProjectionMatrix();
  }
  updateProjectionMatrix(){
    if(!this.isOrthographicCamera)return super.updateProjectionMatrix();
    this.bottom=-this.top;this.right=this.top*this.aspect;this.left=-this.right;
    OrthographicCamera.prototype.updateProjectionMatrix.call(this);
  }
  // Preserve scale on the orbit target plane, even after scroll-to-cursor.
  projectAs(parallel,target,storedHalf){
    const back=new Vector3().subVectors(this.position,target), distance=back.length();
    const half=this.halfHeight(distance);
    if(!parallel&&this.isOrthographicCamera&&!storedHalf){
      this.position.copy(target).addScaledVector(back.normalize(),half/this.slope);
    }
    this.isOrthographicCamera=!!parallel;
    this.isPerspectiveCamera=!parallel;
    this.setHalfHeight(parallel&&storedHalf>0?storedHalf:half);
    this.updateMatrixWorld();
  }
}
