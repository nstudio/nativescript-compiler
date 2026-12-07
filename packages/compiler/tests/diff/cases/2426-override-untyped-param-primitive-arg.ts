// @lenient-both
// A subclass overriding a base method with an untyped parameter (`any`) may be called
// with a primitive (`0`) while the emitted override signature retains the base class parameter type.
class AnimHandle {
  label = 'tween';
}

class BaseJob {
  phase = 0;
  onAnimationUpdate(_animation: AnimHandle) {
    console.log('base', this.phase);
  }
}

class ZoomJob extends BaseJob {
  override onAnimationUpdate(_animation: any) {
    console.log('zoom', this.phase);
  }
}

const job = new ZoomJob();
job.phase = 1;
job.onAnimationUpdate(0);
job.onAnimationUpdate(new AnimHandle());
