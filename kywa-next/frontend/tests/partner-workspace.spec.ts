import {expect,test} from "@playwright/test";

const org=process.env.ORGANIZATION_ID || "kywa";
test.skip(!["ayf","fowi","knps","khidi","knf","kohi","cayf"].includes(org));

test("institution workspace, score badges, draft and report handoff",async({page},info)=>{
  const button=(name:string)=>page.getByRole("button",{name,exact:true});
  await page.goto("/");
  const data=await (await page.request.get("/api/bootstrap")).json();
  const config=data.organization;
  expect(config.id).toBe(org);
  if(org==="ayf"){
    await expect(page.getByLabel("상시 안전점검",{exact:true})).toBeChecked();
    await page.getByLabel("안전보건모니터링",{exact:true}).check();
  }else{
    await page.getByLabel("제출자 성명",{exact:true}).fill("홍길동");
  }
  await page.locator("#description").fill("바닥에 돌출물이 있어 걸려 넘어질 위험");
  await page.locator(".analyze-button").click();
  const row=page.locator(".evaluation-row").first();
  await expect(row).toBeVisible();
  const place=org+"-"+info.project.name+"-가상 점검";
  await row.getByLabel("장소",{exact:true}).fill(place);
  await page.locator(".submit-bar .primary").click();
  await expect(page.locator(".work-toast")).toContainText("제출");
  await button("개선조치 · 재평가").click();
  await button("관리자로 체험하기").click();
  const item=page.locator(".record-item").filter({hasText:place});
  await expect(item).toHaveCount(1);
  const grade=item.locator(".score .badge");
  const label=await grade.innerText();
  const tone=config.policy.grades.find((g:{name:string})=>g.name===label).tone;
  const color=await grade.evaluate(el=>getComputedStyle(el).backgroundColor);
  await button("목록형").click();
  const badge=item.locator(".row-score .badge");
  await expect(badge).toBeVisible();
  await expect(badge).toHaveClass(new RegExp("tone-"+tone));
  await expect(badge).toHaveCSS("background-color",color);
  if(org==="ayf")await expect(item.locator(".row-context")).toHaveText("안전보건모니터링");
  if(org==="knps"||org==="khidi")await expect(item.locator(".row-context")).toHaveText(data.departments[0]);
  expect(await item.evaluate(el=>el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth)).toBe(true);
  await page.locator(".focus-list").screenshot({path:info.outputPath(org+"-list.png")});
  await item.click();
  await expect(page.locator(".work-summary")).toContainText(place);
  const note=page.getByLabel("실제 조치내용",{exact:true});
  await note.fill("모의 현장 조치");
  await button("다른 평가 찾기").click();
  await expect(page.locator(".surface-list .writing")).toBeVisible();
  await page.keyboard.press("Escape");
  await button("위험요인 목록").click();
  await expect(item).toBeFocused();
  await item.click();
  await expect(note).toHaveValue("모의 현장 조치");
  await button("위험요인 목록").click();
  await page.getByLabel("위험요인 검색").fill(place);
  await page.getByLabel("평가 정렬").selectOption("high");
  await button("검색 결과로 보고서 작성").click();
  await expect(page.locator(".export-scope")).toContainText("1건");
  const dl=page.waitForEvent("download",{timeout:12000});
  await page.locator(".download-options button").filter({hasText:/Excel|엑셀/i}).first().click({timeout:5000});
  expect((await dl).suggestedFilename()).toContain(config.short_name+"_");
  await expect(page.locator(".table-panel tbody tr")).toHaveCount(1);
});
