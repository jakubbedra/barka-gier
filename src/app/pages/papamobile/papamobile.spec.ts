import { provideRouter } from '@angular/router';
import { TestBed } from '@angular/core/testing';
import { PapamobileGame } from './papamobile';

describe('PapamobileGame', () => {
  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [PapamobileGame],
      providers: [provideRouter([])],
    })
      .compileComponents();
  });

  it('should create the game', () => {
    const fixture = TestBed.createComponent(PapamobileGame);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should render title', async () => {
    const fixture = TestBed.createComponent(PapamobileGame);
    await fixture.whenStable();
    const compiled = fixture.nativeElement as HTMLElement;
    expect(compiled.querySelector('h1')?.textContent).toContain('Papamobile');
  });
});
