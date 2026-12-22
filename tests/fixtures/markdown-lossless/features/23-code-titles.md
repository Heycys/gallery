# 代码块的标题

Docusaurus、MkDocs、Expressive Code 都把代码块的标题写在围栏的信息串里，Gallery 读一样的写法。

```python title="demo.py" wrap=false
print("一行很长的输出，不自动换行")
```

```ts title='src/app.ts'
const a: number = 1;
```

```js title="隐藏的标题" showtitle=false
console.log(1);
```

```bash title=""
npm install
```

``` title="没有语言.txt"
纯文字
```

```py title=main.py
pass
```

~~~ruby title="a `b`.rb"
puts 1
~~~
