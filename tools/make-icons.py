# Ticket icon (concept 3) + a preview of the count printed on the ticket instead of a badge.
from PIL import Image, ImageDraw, ImageFont
CORAL=(232,72,77,255); WHITE=(255,255,255,255)
FONT='/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
def ticket(size, label=None, label_color=CORAL, scale=8):
    S=size*scale
    im=Image.new('RGBA',(S,S),(0,0,0,0)); d=ImageDraw.Draw(im)
    d.rounded_rectangle([0,0,S-1,S-1],radius=int(S*.24),fill=CORAL)
    x0,y0,x1,y1=S*.12,S*.25,S*.88,S*.75
    d.rounded_rectangle([x0,y0,x1,y1],radius=int(S*.08),fill=WHITE)
    r=S*.075
    for cx in (x0,x1): d.ellipse([cx-r,S*.5-r,cx+r,S*.5+r],fill=CORAL)
    # perforation
    for k in range(5):
        yy=y0+S*.055+k*S*.08
        d.rounded_rectangle([S*.31,yy,S*.33,yy+S*.045],radius=max(1,int(S*.01)),fill=(232,72,77,110))
    if label is None:
        cx,cy,rr=S*.6,S*.5,S*.13
        d.polygon([(cx-rr*.55,cy-rr),(cx-rr*.55,cy+rr),(cx+rr,cy)],fill=CORAL)
    else:
        fs=int(S*(.34 if len(label)<=2 else .27))
        f=ImageFont.truetype(FONT,fs)
        tw=d.textlength(label,font=f); bb=d.textbbox((0,0),label,font=f)
        th=bb[3]-bb[1]
        d.text((S*.6-tw/2, S*.5-th/2-bb[1]),label,font=f,fill=label_color)
    return im.resize((size,size),Image.LANCZOS)
if __name__=='__main__':
    for s in (16,32,48,128): ticket(s).save(f'/home/claude/anime-queue/icons/{s}.png')
    # preview sheet
    W,H=980,330
    sh=Image.new('RGBA',(W,H),(245,245,247,255)); sd=ImageDraw.Draw(sh)
    f=ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',17); fb=ImageFont.truetype(FONT,18)
    sd.text((24,16),'Квиток: як виглядає на панелі Chrome (16 px і 32 px), світла й темна тема',font=fb,fill=(30,30,30))
    rows=[('Немає тайтлів',None,CORAL),('Дивлюсь 9',"9",CORAL),('Дивлюсь 12',"12",CORAL),('Щойно додано','+1',(31,157,85,255))]
    for i,(name,lab,col) in enumerate(rows):
        x=24+i*238
        sd.text((x,56),name,font=f,fill=(60,60,60))
        big=ticket(96,lab,col); sh.alpha_composite(big,(x+60,84))
        for t,(bg,yy) in enumerate([((223,225,229,255),196),((53,54,58,255),256)]):
            sd.rounded_rectangle([x,yy,x+210,yy+48],radius=10,fill=bg)
            sh.alpha_composite(ticket(16,lab,col),(x+30,yy+16))
            sh.alpha_composite(ticket(32,lab,col),(x+70,yy+8))
            sh.alpha_composite(ticket(24,lab,col),(x+130,yy+12))
    sh.convert('RGB').save('/home/claude/ticket-preview.png')
    print('ok')
