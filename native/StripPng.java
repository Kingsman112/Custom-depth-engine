package studio.customdepth.engine;

import java.io.*;
import java.util.zip.CRC32;
import java.util.zip.Deflater;
import java.util.zip.DeflaterOutputStream;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;

// One strip in memory, one continuous zlib stream split into bounded PNG IDAT chunks.
final class StripPng implements Closeable {
    private final DataOutputStream stream;
    private final Deflater deflater = new Deflater(3);
    private final DeflaterOutputStream packed;
    private final int width, height, stride;
    private int nextX, nextY, rows;
    private byte[] strip;
    StripPng(OutputStream dest,int w,int h) throws IOException {
        if(w<1||h<1||w>24000||h>24000||(long)w*h>120000000)throw new IOException("Unsupported dimensions");
        width=w; height=h; stride=1+w*3;
        stream=new DataOutputStream(new BufferedOutputStream(dest,65536));
        stream.writeLong(0x89504e470d0a1a0aL);
        byte[] header=ByteBuffer.allocate(13).putInt(w).putInt(h).put((byte)8).put((byte)2).array();
        chunk("IHDR",header,0,header.length);
        packed=new DeflaterOutputStream(new OutputStream(){
            @Override public void write(int value)throws IOException {write(new byte[]{(byte)value},0,1);}
            @Override public void write(byte[] data,int offset,int length)throws IOException {
                if(length>0)chunk("IDAT",data,offset,length);
            }
        },deflater,65536);
    }
    private void chunk(String name,byte[] data,int off,int n)throws IOException {
        CRC32 check=new CRC32();
        byte[] type=name.getBytes(StandardCharsets.US_ASCII);
        check.update(type);check.update(data,off,n);
        stream.writeInt(n);stream.write(type);stream.write(data,off,n);stream.writeInt((int)check.getValue());
    }
    void append(int x,int y,int w,int h,byte[] rgba)throws IOException {
        if(x!=nextX||y!=nextY||w<1||h<1||w>1024||h>512||x+w>width||y+h>height||rgba.length!=w*h*4)
            throw new IOException("Invalid output tile");
        if(x==0){
            rows=h;
            if(strip==null||strip.length<stride*h)strip=new byte[stride*h];
        }
        if(h!=rows)throw new IOException("Mismatched row height");
        for(int j=0;j<h;j++){
            int dst=j*stride+1+x*3,src=j*w*4;
            for(int i=0;i<w;i++,src+=4){
                strip[dst++]=rgba[src];strip[dst++]=rgba[src+1];strip[dst++]=rgba[src+2];
            }
        }
        nextX+=w;
        if(nextX==width){
            packed.write(strip,0,rows*stride);
            nextX=0;nextY+=rows;
        }
    }
    void finish()throws IOException {
        if(nextY!=height||nextX!=0)throw new IOException("Incomplete image");
        packed.finish();
        chunk("IEND",new byte[0],0,0);
        stream.flush();
    }
    @Override public void close()throws IOException {deflater.end();stream.close();}
}
