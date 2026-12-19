---
title: GitHub 风格的综合示例
状态: 进行中
"带 引号的键": 值
tags: [gallery, markdown]
# 一行注释
---

正文第一段，带脚注[^1]和命名脚注[^note]，还有表情 :smile: :+1: 和不认得的 :not-an-emoji:。

[^1]: 第一个脚注。
[^note]: 命名脚注，**带粗体**。

    第二段，缩进四格。

> [!NOTE]
> 有用的信息。

> [!TIP]
> 一个小窍门。

> [!IMPORTANT]
> 重要的事。

> [!WARNING]
> 要小心。

> [!CAUTION]
> 有风险。

> 引用里的脚注定义[^q]。
>
> [^q]: 写在引用里的脚注。

## 待办

- [ ] 没做
- 普通一项
- [x] 做完了

1. [ ] 编号的待办

## 对齐的表格

| 左 | 中 | 右 |
| :--- | :---: | ---: |
| a | b | c |

##### 第五级标题

###### 第六级标题

跳到 [对齐的表格](#对齐的表格) 和 [待办](#待办)。

<div align="center">居中的一段 HTML</div>

按 <kbd>Ctrl</kbd> 键，<abbr title="HyperText Markup Language">HTML</abbr>，<span style="color:red">红字</span>。

<!-- 块之间的注释 -->

行内的注释 <!-- 看不见 --> 之后的字。

<details>
<summary>点开看</summary>

折叠里的字。

</details>

    缩进写的代码

```mermaid
flowchart LR
  A --> B --> C
```

```js
const a = 1;
```
 缩进一格、跟在代码后面的段落。

[[像双链的字]] 和 ==像高亮的字== 在 GitHub 上照字显示。

## 安全

<script>alert("x")</script>

<style>body { display: none }</style>

<div onclick="alert(1)">点我</div>

<p><a href="javascript:alert(1)">链接</a></p>

行内的 <img src="x.png" onerror="alert(1)"> 和 <iframe src="https://example.com"></iframe>。
