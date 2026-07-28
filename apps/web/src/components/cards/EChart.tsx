import * as echarts from 'echarts';
import { useEffect, useRef } from 'react';
import { useTheme } from '../../lib/theme';

/** Thin ECharts wrapper: init, dispose, container-resize, theme awareness. */
export function EChart({
  option,
  className,
  onItemClick,
}: {
  option: echarts.EChartsOption;
  className?: string;
  /** Bir çubuğa/dilime tıklanınca kategori etiketini bildirir (filtreleme). */
  onItemClick?: (label: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const chartRef = useRef<echarts.ECharts | null>(null);
  const { dark } = useTheme();
  // Ref üzerinden okunur: handler değişince grafik yeniden kurulmaz.
  const clickRef = useRef(onItemClick);
  clickRef.current = onItemClick;

  useEffect(() => {
    if (!ref.current) return;
    const chart = echarts.init(ref.current, dark ? 'dark' : undefined, { renderer: 'canvas' });
    chartRef.current = chart;
    chart.on('click', (params: { name?: string }) => {
      if (params.name) clickRef.current?.(String(params.name));
    });
    const observer = new ResizeObserver(() => chart.resize());
    observer.observe(ref.current);
    return () => {
      observer.disconnect();
      chart.dispose();
      chartRef.current = null;
    };
  }, [dark]);

  useEffect(() => {
    chartRef.current?.setOption(
      { backgroundColor: 'transparent', ...option },
      { notMerge: true },
    );
  }, [option, dark]);

  return <div ref={ref} className={className ?? 'h-full w-full'} />;
}
