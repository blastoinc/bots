/** Chat Markdown styles. Colors come from the theme tokens, so light and dark both follow. */
export const markdownStyle = String.raw`
.blasto-md{min-width:0;white-space:normal;overflow-wrap:anywhere}
.blasto-md :is(p,ul,ol,blockquote,pre,hr,.md-table){margin:0 0 .75em}
.blasto-md :is(h1,h2,h3,h4,h5,h6){margin:1.1em 0 .45em;font:600 1em/1.35 var(--blasto-font-heading);color:var(--ink)}
.blasto-md h1{font-size:1.35em}
.blasto-md h2{font-size:1.2em}
.blasto-md h3{font-size:1.08em}
.blasto-md p{color:inherit;font:inherit}
.blasto-md strong{margin:0;font:inherit;font-weight:600}
.blasto-md :is(ul,ol){padding-left:1.6em}
.blasto-md li+li{margin-top:.25em}
.blasto-md li>:is(ul,ol){margin:.25em 0 0}
.blasto-md blockquote{padding-left:1em;border-left:3px solid var(--blasto-line-strong);color:var(--muted)}
.blasto-md hr{margin:1.25em 0}
.blasto-md :is(pre,code){font:.875em/1.55 ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.blasto-md code{padding:.12em .35em;background:var(--blasto-surface-hover);border-radius:5px}
.blasto-md pre{padding:12px 14px;overflow-x:auto;white-space:pre;tab-size:4;overflow-wrap:normal;background:var(--blasto-surface-hover);border:1px solid var(--line);border-radius:10px}
.blasto-md pre code{padding:0;background:none;font:inherit}
.blasto-md .md-table{max-width:100%;overflow-x:auto;border:1px solid var(--line);border-radius:10px}
.blasto-md table{width:100%;border-collapse:collapse;font:400 .875em/1.5 var(--blasto-font-body)}
.blasto-md :is(th,td){padding:8px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top;overflow-wrap:normal}
.blasto-md th{background:var(--blasto-surface-hover);color:var(--ink);font-weight:600}
.blasto-md tr:last-child td{border-bottom:0}
.blasto-md>:first-child,.blasto-md :is(li,blockquote)>:first-child{margin-top:0}
.blasto-md>:last-child,.blasto-md :is(li,blockquote)>:last-child{margin-bottom:0}
`

/**
 * Browser source for renderMarkdown(text), which returns safe HTML for GitHub-Flavored Markdown.
 * Text always passes through escape and links through address, so raw HTML and unsafe URLs never reach the page.
 * It stays a string because minifying a function would break copying it into the page.
 */
export const markdownScript = String.raw`
const renderMarkdown=(()=>{
  const MAX_DEPTH=12
  const escape=v=>v.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&#39;')
  const punctuation=/[\p{P}\p{S}]/u
  function address(url){
    if(/[\x00-\x1f\x7f\\]/.test(url)||!/^(?:https?:\/\/[^\/]|mailto:|\/(?!\/))/i.test(url))return ''
    return url.replaceAll(' ','%20')
  }
  const anchor=(url,html)=>'<a href="'+escape(url)+'"'+(/^http/i.test(url)?' target="_blank" rel="noopener noreferrer"':'')+'>'+html+'</a>'

  // Pairs *, _ and ~~ runs. A run without a partner stays as typed, which keeps partial replies readable.
  function emphasis(nodes){
    const openers=[],floor={}
    nodes.forEach((node,at)=>{
      while(node.close&&node.count){
        const key=node.mark+node.open+node.size%3,low=floor[key]||0
        let o=openers.length-1
        for(;o>=0&&openers[o].at>=low;o--){
          const x=openers[o]
          if(x.mark===node.mark&&!((x.close||node.open)&&(x.size+node.size)%3===0&&x.size%3))break
        }
        if(o<0||openers[o].at<low){floor[key]=at;break}
        const opener=openers[o],used=Math.min(2,opener.count,node.count)
        const tag=node.mark==='~'?'del':used===2?'strong':'em'
        opener.count-=used
        node.count-=used
        opener.after='<'+tag+'>'+opener.after
        node.before+='</'+tag+'>'
        openers.length=opener.count?o+1:o
      }
      if(node.open&&node.count){node.at=at;openers.push(node)}
    })
    return nodes.map(x=>x.mark?x.before+x.mark.repeat(x.count)+x.after:x.html).join('')
  }

  function inline(text){
    const nodes=[],brackets=[],missing={}
    const target=/\(\s{0,9}(?:<([^<>\n]*)>|((?:[^\s()<>\\]|\\.|\([^\s()]*\))*))(?:\s{1,9}(?:"[^"]*"|'[^']*'|\([^()]*\)))?\s{0,9}\)/y
    const bare=/https?:\/\/[^\s<>\[\]\x60"]+/iy
    const angle=/<((?:https?:\/\/|mailto:)[^\s<>]+)>/iy
    const plain=/[^\\\x60\[\]!<*_~\nhH]+/y
    const at=(pattern,i)=>{pattern.lastIndex=i;return pattern.exec(text)}
    const add=(html,label)=>nodes.push({html,label})
    let i=0
    while(i<text.length){
      const c=text[i],next=text[i+1]
      let match=at(plain,i)
      if(match){add(escape(match[0]));i+=match[0].length;continue}
      if(c==='\\'&&next&&/[!-\/:-@\[-\x60{-~]/.test(next)){add(escape(next));i+=2;continue}
      if(c==='\n'){add('<br>');i++;continue}
      if(c==='\x60'){
        const run=at(/\x60+/y,i)[0]
        let end=missing[run.length]?-1:i+run.length
        while(end>=0){
          end=text.indexOf(run,end)
          if(end<0)break
          const size=at(/\x60+/y,end)[0].length
          if(size===run.length)break
          end+=size
        }
        if(end<0){missing[run.length]=true;add(run);i+=run.length;continue}
        const code=text.slice(i+run.length,end).replaceAll('\n',' ')
        add('<code>'+escape(/^ .*[^ ].* $/.test(code)?code.slice(1,-1):code)+'</code>')
        i=end+run.length
        continue
      }
      // Images become links, so a reply never loads remote content by itself.
      if(c==='['||c==='!'&&next==='['){
        brackets.push(nodes.length)
        add(c==='['?'[':'![')
        i+=c==='['?1:2
        continue
      }
      if(c===']'){
        const start=brackets.pop()
        match=start===undefined?null:at(target,i+1)
        if(!match){add(']');i++;continue}
        const url=address((match[1]??match[2]).replace(/\\([!-\/:-@\[-\x60{-~])/g,'$1'))
        const label=emphasis(nodes.splice(start).slice(1).map(x=>x.label?{html:x.label}:x))
        if(url){add(anchor(url,label||escape(url)),label||escape(url));brackets.length=0}
        else add(label)
        i+=1+match[0].length
        continue
      }
      if(c==='<'&&(match=at(angle,i))&&address(match[1])){
        add(anchor(match[1],escape(match[1])),escape(match[1]))
        i+=match[0].length
        continue
      }
      if((c==='h'||c==='H')&&!/[\p{L}\p{N}_\/]/u.test(text[i-1]||' ')&&(match=at(bare,i))){
        let end=match[0].length,extra=match[0].split(')').length-match[0].split('(').length
        // Sentence punctuation and an unpaired closing parenthesis are not part of the address.
        while(/[?!.,:;*_~']/.test(match[0][end-1])||match[0][end-1]===')'&&extra-->0)end--
        const url=match[0].slice(0,end)
        if(address(url)){add(anchor(url,escape(url)),escape(url));i+=url.length;continue}
      }
      if('*_~'.includes(c)){
        let end=i
        while(text[end]===c)end++
        const size=end-i
        if(c!=='~'||size===2){
          const before=text.slice(Math.max(0,i-2),i).match(/.$/su)?.[0]||' '
          const after=end<text.length?String.fromCodePoint(text.codePointAt(end)):' '
          const spaceBefore=/\s/.test(before),spaceAfter=/\s/.test(after)
          const markBefore=punctuation.test(before),markAfter=punctuation.test(after)
          const left=!spaceAfter&&(!markAfter||spaceBefore||markBefore)
          const right=!spaceBefore&&(!markBefore||spaceAfter||markAfter)
          nodes.push({mark:c,size,count:size,before:'',after:'',
            open:left&&(c!=='_'||!right||markBefore),close:right&&(c!=='_'||!left||markAfter)})
        }else add(text.slice(i,end))
        i=end
        continue
      }
      add(escape(c))
      i++
    }
    return emphasis(nodes)
  }

  const fence=/^ {0,3}(\x60{3,}|~{3,})([^\x60]*)$/
  const heading=/^ {0,3}(#{1,6})(?=\s|$)(.*)$/
  const rule=/^ {0,3}([-*_])(?:\s*\1){2,}\s*$/
  const quote=/^ {0,3}> ?/
  const item=/^( {0,3})([-*+]|\d{1,9}[.)])(?:([ \t]+)(.*))?$/
  const indent=line=>line.length-line.trimStart().length
  // Removes up to n columns of indentation and keeps the rest as typed. A tab counts as four columns.
  function outdent(line,n){
    let i=0
    for(;n>0&&(line[i]===' '||line[i]==='\t');i++)n-=line[i]==='\t'?4:1
    return ' '.repeat(Math.max(0,-n))+line.slice(i)
  }
  function cells(line){
    const row=line.trim(),parts=['']
    for(let i=0;i<row.length;i++){
      if(row[i]==='\\'&&row[i+1]==='|'){parts[parts.length-1]+='|';i++}
      else if(row[i]==='|')parts.push('')
      else parts[parts.length-1]+=row[i]
    }
    if(row[0]==='|')parts.shift()
    if(parts.length&&!parts.at(-1).trim())parts.pop()
    return parts.map(x=>x.trim())
  }
  function columns(lines,i){
    if(!lines[i].includes('|')||!/^[\s|:-]+$/.test(lines[i+1]||'')||!lines[i+1].includes('-'))return
    const marks=cells(lines[i+1])
    if(marks.length&&marks.every(x=>/^:?-+:?$/.test(x))&&marks.length===cells(lines[i]).length)
      return marks.map(x=>x.endsWith(':')?x[0]===':'?'center':'right':'')
  }
  // Like GitHub, "2025. Text" inside a paragraph is not a list.
  const interrupts=line=>{
    const m=line.match(item)
    return fence.test(line)||heading.test(line)||rule.test(line)||quote.test(line)||!!(m&&m[4]?.trim()&&(m[2].length===1||/^1[.)]$/.test(m[2])))
  }

  // lines have spaces for indentation and decide the structure. raw has the same lines as typed, for code.
  function blocks(lines,raw,depth,tight){
    let html='',i=0
    while(i<lines.length){
      const line=lines[i]
      if(!line.trim()){i++;continue}
      let m,align
      if(depth<MAX_DEPTH){
        if(m=line.match(fence)){
          // An open fence runs to the end, so code shows while a reply is still arriving.
          const close=new RegExp('^ {0,3}'+m[1][0]+'{'+m[1].length+',}\\s*$')
          const code=[]
          for(i++;i<lines.length&&!close.test(lines[i]);i++)code.push(outdent(raw[i],indent(line)))
          i++
          const lang=m[2].trim().match(/^[\w+#.-]+/)?.[0]
          html+='<pre><code'+(lang?' class="language-'+escape(lang)+'"':'')+'>'+escape(code.join('\n'))+'</code></pre>'
          continue
        }
        if(indent(line)>3){
          const code=[]
          for(;i<lines.length&&(indent(lines[i])>3||!lines[i].trim());i++)code.push(outdent(raw[i],4))
          html+='<pre><code>'+escape(code.join('\n').trimEnd())+'</code></pre>'
          continue
        }
        if(m=line.match(heading)){
          const tag='h'+m[1].length
          html+='<'+tag+'>'+inline(m[2].trim().replace(/(^|\s)#+$/,'').trim())+'</'+tag+'>'
          i++
          continue
        }
        if(rule.test(line)){html+='<hr>';i++;continue}
        if(quote.test(line)){
          const start=i,unquote=x=>x.replace(quote,'')
          while(i<lines.length&&quote.test(lines[i]))i++
          html+='<blockquote>'+blocks(lines.slice(start,i).map(unquote),raw.slice(start,i).map(unquote),depth+1)+'</blockquote>'
          continue
        }
        if(m=line.match(item)){
          const base=m[1].length,kind=m[2].at(-1),ordered=m[2].length>1,items=[],raws=[]
          const add=(row,typed=row)=>{items.at(-1).push(row);raws.at(-1).push(typed)}
          let loose=false,blank=false,width=0
          for(;i<lines.length;i++){
            const row=lines[i],own=row.match(item)
            if(!row.trim()){blank=true;add('',outdent(raw[i],width));continue}
            // Models often indent nested items by two spaces, so that is enough here.
            if(items.length&&indent(row)>base+1)add(row.slice(Math.min(indent(row),width)),outdent(raw[i],width))
            else if(own&&own[2].at(-1)===kind&&own[2].length>1===ordered&&!rule.test(row)){
              const gap=own[3]?.length||1
              width=own[1].length+own[2].length+(gap>4?1:gap)
              items.push([])
              raws.push([])
              add(' '.repeat(gap>4?gap-1:0)+(own[4]||''))
            }else if(!blank&&!interrupts(row)&&!own&&!columns(lines,i))add(row.trimStart())
            else break
            if(blank)loose=true
            blank=false
          }
          const tag=ordered?'ol':'ul',start=parseInt(m[2])
          html+='<'+tag+(ordered&&start!==1?' start="'+start+'"':'')+'>'+
            items.map((x,n)=>'<li>'+blocks(x,raws[n],depth+1,!loose)+'</li>').join('')+'</'+tag+'>'
          continue
        }
        if(align=columns(lines,i)){
          const row=(line,tag)=>{
            const values=cells(line)
            return '<tr>'+align.map((side,n)=>'<'+tag+(side?' style="text-align:'+side+'"':'')+'>'+inline(values[n]||'')+'</'+tag+'>').join('')+'</tr>'
          }
          html+='<div class="md-table"><table><thead>'+row(line,'th')+'</thead>'
          let body=''
          for(i+=2;i<lines.length&&lines[i].includes('|')&&!interrupts(lines[i]);i++)body+=row(lines[i],'td')
          html+=(body?'<tbody>'+body+'</tbody>':'')+'</table></div>'
          continue
        }
      }
      const paragraph=[]
      do paragraph.push(lines[i++].trim())
      while(i<lines.length&&lines[i].trim()&&(depth>=MAX_DEPTH||!interrupts(lines[i])&&!columns(lines,i)))
      const content=inline(paragraph.join('\n'))
      html+=tight?content:'<p>'+content+'</p>'
    }
    return html
  }
  return text=>{
    const raw=String(text??'').replace(/\r\n?/g,'\n').split('\n')
    return '<div class="blasto-md">'+blocks(raw.map(line=>line.replace(/^[ \t]+/,x=>x.replaceAll('\t','    '))),raw,0)+'</div>'
  }
})()
`
