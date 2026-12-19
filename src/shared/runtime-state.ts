export class RuntimeState {
  private acceptingTraffic = false;

  markAcceptingTraffic(): void {
    this.acceptingTraffic = true;
  }

  markNotAcceptingTraffic(): void {
    this.acceptingTraffic = false;
  }

  isAcceptingTraffic(): boolean {
    return this.acceptingTraffic;
  }
}
