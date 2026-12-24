import { TestBed } from '@angular/core/testing';
import { StatusChipsComponent } from './status-chips.component';
import { StatusPillComponent } from '../status-pill/status-pill.component';

describe('StatusChipsComponent', () => {
  it('shows each chip with its count and says which one was picked', async () => {
    await TestBed.configureTestingModule({ imports: [StatusChipsComponent] }).compileComponents();
    const fixture = TestBed.createComponent(StatusChipsComponent);
    fixture.componentInstance.chips = [
      { id: 'ANY', label: 'All', count: 3 },
      { id: 'FAILED', label: 'Failed', count: 0, tone: 'failed' },
    ];
    fixture.componentInstance.selected = 'ANY';
    fixture.componentInstance.testId = 'chip';
    const picked: string[] = [];
    fixture.componentInstance.picked.subscribe((id) => picked.push(id));
    fixture.detectChanges();
    const root = fixture.nativeElement as HTMLElement;

    const all = root.querySelector('[data-testid="chip-ANY"]') as HTMLButtonElement;
    const failed = root.querySelector('[data-testid="chip-FAILED"]') as HTMLButtonElement;
    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(failed.getAttribute('data-tone')).toBe('failed');
    expect(failed.textContent).toContain('Failed');
    expect(failed.textContent).toContain('0');

    all.click();
    failed.click();
    expect(picked).toEqual(['FAILED']);
  });
});

describe('StatusPillComponent', () => {
  it('shows the label in its tone, on a picture when asked', async () => {
    await TestBed.configureTestingModule({ imports: [StatusPillComponent] }).compileComponents();
    const fixture = TestBed.createComponent(StatusPillComponent);
    fixture.componentInstance.tone = 'unmonitored';
    fixture.componentInstance.label = 'Unmonitored';
    fixture.componentInstance.overlay = true;
    fixture.detectChanges();
    const pill = (fixture.nativeElement as HTMLElement).querySelector('.status-pill');

    expect(pill?.textContent).toBe('Unmonitored');
    expect(pill?.getAttribute('data-tone')).toBe('unmonitored');
    expect(pill?.classList).toContain('status-pill--overlay');
  });
});
