import {test,expect} from "@playwright/test";

test.skip(!!process.env.ORGANIZATION_ID && process.env.ORGANIZATION_ID!=="kywa");

test("KYWA navigation, responsive list, guarded report selection",async({page},info)=>{
  test.setTimeout(90000);
  let reads=0;
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.route("**/api/assessments?*",async route=>{
    reads++;
    const response=await route.fetch();
    const base=(await response.json()).items.find((x:any)=>x.status==="접수");
    const items=Array.from({length:135},(_,i)=>({...base,id:"row-"+String(i).padStart(3,"0"),photo_urls:[],photo_url:"",
      facility:"중앙",after:null,created_at:"2026-10-30T09:00:00+09:00",
      before:{...base.before,score:i%5+1,grade:i%5<3?"매우 낮음":"낮음",tone:i%5<3?0:1,location:"시설 점검 "+(i+1),scenario:i<8?"계단 난간 고정 상태 확인":"통행로 보도블록 파손"}}));
    await route.fulfill({json:{items,issues:[]}});
  });
  await page.goto("/#actions");
  await button("관리자로 체험하기").click();
  const entries=page.locator(".record-item");
  await expect(entries).toHaveCount(135);
  await button("목록형").click();
  const reads0=reads;
  for(const width of info.project.name==="desktop"?[2560,1920,1440,1024,768,390,360]:[390,360]){
    await page.setViewportSize({width,height:width===2560?1080:850});
    for(const theme of ["light","dark"]){
      if(await page.locator("html").getAttribute("data-theme")!==theme)await page.locator(".theme-toggle").click();
      for(const mode of ["카드형","목록형"]){
        await button(mode).click();
        const box=page.locator(".record-list-body");
        await expect(button(mode),width+" "+theme+" "+mode).toHaveAttribute("aria-pressed","true");
        await expect(box,width+" "+theme+" "+mode).toBeVisible();
        expect(await box.evaluate(e=>e.scrollWidth<=e.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1),width+" "+mode).toBe(true);
        if([390,1440,2560].includes(width)&&theme==="dark"){
          await page.locator(".focus-list").screenshot({path:info.outputPath("list-"+mode+"-"+width+".png")});
        }
      }
    }
  }
  expect(reads).toBe(reads0);
  await entries.nth(36).click();
  await expect(page.locator(".work-tools")).toContainText("37 / 135");
  await page.getByLabel("실제 조치내용",{exact:true}).fill("임시 조치");
  await button("다른 평가 찾기").click();
  await page.getByLabel("현재 목록에서 찾기").fill("난간");
  await expect(entries).toHaveCount(8);
  await page.keyboard.press("Escape");
  await expect(button("다른 평가 찾기")).toBeFocused();
  await button("위험요인 목록").click();
  await expect(entries.nth(36)).toBeFocused();
  await expect(entries.nth(36)).toBeInViewport();
  await entries.nth(36).click();
  await expect(page.getByLabel("실제 조치내용",{exact:true})).toHaveValue("임시 조치");
  await button("위험요인 목록").click();
  await page.getByLabel("위험요인 검색").fill("난간");
  await page.getByLabel("평가 정렬").selectOption("high");
  await expect(entries).toHaveCount(8);
  await expect(entries.first()).toContainText("시설 점검 5");
  await button("결과보고서").click();
  await expect(page.locator(".export-scope")).toContainText("135건");
  await expect(page.locator(".download-options button").first()).toBeDisabled();
  await button("개선조치 · 재평가").click();
  await button("검색 결과로 보고서 작성").click();
  await expect(page.locator(".export-scope")).toContainText("8건");
  let posts=0;
  await page.route("**/api/report-jobs",async r=>{
    posts++;
    const body=r.request().postDataJSON();
    expect(body.keyword).toBe("난간");
    expect(body.order).toBe("high");
    expect(body.expected).toHaveLength(8);
    await r.fulfill({status:409,json:{detail:"평가가 변경되었습니다.",retryable:false}});
  });
  await page.locator(".download-options button").first().click();
  await expect(page.locator(".work-feedback.problem")).toBeVisible();
  expect(posts).toBe(1);
  await expect(page.locator(".export-scope")).toContainText("8건");
  await button("검색 조건 해제").click();
  await expect(page.locator(".export-scope")).toContainText("135건");
});

test("KYWA slow loading stays square, report errors are not empty data",async({page},info)=>{
  let release!:()=>void;
  const gate=new Promise<void>(resolve=>release=resolve);
  await page.route("**/api/assessments?*",async route=>{
    await gate;
    await route.fulfill({status:503,json:{detail:"조회 오류",retryable:false}});
  });
  await page.goto("/#reports");
  await page.getByRole("button",{name:"관리자로 체험하기"}).click();
  const icon=page.locator(".work-feedback .loading-scene");
  for(const width of [360,768,1440,2560]){
    await page.setViewportSize({width,height:width===2560?1080:850});
    await expect(icon).toBeVisible();
    const b=await icon.boundingBox();
    expect(b?.height).toBe(36);
    expect(b?.width).toBe(36);
    await expect(page.locator(".report-grid")).toHaveCount(0);
    if(width===2560)await page.locator(".work-feedback").screenshot({path:info.outputPath("loading.png")});
  }
  await page.emulateMedia({reducedMotion:"reduce"});
  expect(await icon.evaluate(e=>e.getAnimations({subtree:true}).length)).toBe(0);
  release();
  await expect(page.getByRole("button",{name:"목록 다시 불러오기"})).toBeVisible();
  await expect(page.locator(".table-panel,.report-grid")).toHaveCount(0);
  await expect(page.locator(".stat strong").first()).toContainText("—");
});

test("KYWA row scores match card grades and keep before/after distinct",async({page},info)=>{
  const grades=["매우 낮음","낮음","보통","약간 높음","높음","매우 높음"];
  const risk=(tone:number)=>({score:[2,6,8,12,15,20][tone],grade:grades[tone],tone});
  await page.route("**/api/assessments?*",async route=>{
    const base=(await (await route.fetch()).json()).items.find((x:any)=>x.status==="접수");
    const items=grades.map((_,i)=>({...base,id:"score-"+i,created_at:"2026-10-30T09:00:00+09:00",
      facility:"중앙",department:"시설관리",status:i===3?"완료":"접수",
      photo_urls:i%2?["/photo/example"]:[],photo_url:"",
      before:{...base.before,...risk(i),scenario:["바닥 케이블 걸림 위험","통로 주변에 적재된 운동 기구","계단 끝단 식별 어려움","바닥 물기로 인한 미끄러짐","난간 고정 부위 흔들림","충전부 노출로 인한 감전 위험"][i],location:["휴게실","체육관","중앙 계단","강당 출입구","옥상 난간","전기실"][i]},
      after:i===3?{...risk(1),text:"미끄럼 방지 처리",photo_url:""}:null}));
    await route.fulfill({json:{items,issues:[]}});
  });
  await page.goto("/#actions");
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await button("관리자로 체험하기").click();
  await expect(page.locator(".record-item")).toHaveCount(6);
  const colors=(selector:string)=>page.locator(selector).evaluateAll(nodes=>nodes.map(node=>{
    const style=getComputedStyle(node);
    return [style.color,style.backgroundColor];
  }));
  for(const theme of ["light","dark"]){
    if(await page.locator("html").getAttribute("data-theme")!==theme)await page.locator(".theme-toggle").click();
    await button("카드형").click();
    const expected=await colors(".record-item .score .badge");
    expect(new Set(expected.map(x=>x[1])).size).toBe(3);
    await button("목록형").click();
    const pair=page.locator('[data-record="score-3"]');
    await expect(pair.locator(".row-score .badge")).toHaveText(["12점","6점"]);
    for(const width of info.project.name==="desktop"?[1440,1024,768,390,360,320]:[390,360]){
      await page.setViewportSize({width,height:920});
      const current=".row-score-step:last-child .badge";
      expect(await colors(current)).toEqual(expected);
      if(width<=390)expect(await page.locator(".row-site").evaluateAll(sites=>sites.every(s=>s.clientHeight<=24))).toBe(true);
      const left=await page.locator(".row-score-step:first-child .badge:visible").evaluateAll(el=>el.map(x=>x.getBoundingClientRect().left));
      expect(Math.max(...left)-Math.min(...left)).toBeLessThan(1);
      expect(await page.locator(".entry-cell:has(.photo-count)").evaluateAll(rows=>rows.every(row=>{
        const photo=row.querySelector(".photo-count")!.getBoundingClientRect();
        const status=row.querySelector(".row-status .badge")!.getBoundingClientRect();
        return photo.left>status.right;
      }))).toBe(true);
      await expect(pair).toHaveAccessibleName(/개선 후.*6점.*낮음/);
      await expect(pair.locator(".row-score-step").first()).toBeVisible({visible:width>=1440});
      expect(await page.locator(current).evaluateAll(badges=>badges.every(b=>{
        const r=b.getBoundingClientRect(),row=b.closest(".record-item")!;
        return b.scrollWidth<=b.clientWidth && r.width>=42 && r.right<=row.getBoundingClientRect().right &&
          row.scrollWidth<=row.clientWidth+1 && row.querySelector(".record-date")!.getBoundingClientRect().left>r.right;
      })),theme+" "+width).toBe(true);
      if([1440,390,320].includes(width))await page.locator(".focus-list").screenshot({path:info.outputPath("scores-"+theme+"-"+width+".png")});
    }
  }
});
