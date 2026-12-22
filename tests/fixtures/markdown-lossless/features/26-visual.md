# 可视化块

本篇有几块用 HTML、CSS 和 SVG 写的画面，Gallery 里画出来，别的工具里是代码块。

```gallery
<style>
  .stat { display: flex; gap: 16px; }
  .stat > div { flex: 1; padding: 12px 16px; border-radius: 10px; background: color-mix(in srgb, var(--doc-text) 4%, transparent); }
  .stat b { font-size: 24px; }
</style>
<div class="stat">
  <div><small>完成</small><div><b>18</b></div></div>
  <div><small>进行中</small><div><b>5</b></div></div>
</div>
```

正文一段，夹在两块之间。

```gallery title="季度概览" showtitle=false
<figure class="doc-figure">
  <h3>完成情况</h3>
  <svg viewBox="0 0 120 40" role="img" aria-label="三段进度">
    <rect x="0" y="12" width="120" height="16" rx="8" fill="none" stroke="currentColor" stroke-width="1"/>
    <rect x="0" y="12" width="72" height="16" rx="8" fill="var(--doc-accent)"/>
  </svg>
  <figcaption>示意图</figcaption>
</figure>
```

> 引用里的一块：
>
> ```gallery
> <p style="color: var(--doc-muted)">小字</p>
> ```

- 列表项里的一块

  ```gallery
  <div><b>1</b></div>
  ```

````gallery
<div>写着三个反引号：```，所以围栏用了四个</div>
````

```gallery

<div>

  中间有空行的块

</div>

```

```gallery
name: 另一个工具用这个词写的配置
```

```gallery-card
<card>
  <text>一张没转换的卡片，只是一个代码块</text>
</card>
```

收尾一段。
