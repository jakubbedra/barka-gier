import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { KotkiGame } from './kotki';

describe('KotkiGame', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [KotkiGame],
      providers: [provideRouter([])],
    })
      .compileComponents();
  });

  it('should create the game', () => {
    const fixture = TestBed.createComponent(KotkiGame);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(KotkiGame);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Kotki w piwnicy');
  });
});
