package studio.customdepth.engine;

import java.io.*;
import java.util.zip.*;
import java.util.Arrays;
import java.nio.file.Files;
import java.nio.ByteBuffer;

class StripPngTest {
    static void verify(int w, int h) throws Exception {
        File file=Files.createTempFile("focalis-test-", ".png").toFile();
        try {
            try(StripPng png=new StripPng(new FileOutputStream(file),w,h)){
                for(int y=0;y<h;y+=512){
                    int rows=Math.min(512,h-y);
                    for(int x=0;x<w;x+=512){
                        int cols=Math.min(512,w-x);
                        byte[] buffer=new byte[cols*rows*4];
                        Arrays.fill(buffer,(byte)(x/512+y/512));
                        png.append(x,y,cols,rows,buffer);
                    }
                }
                png.finish();
            }
            ByteArrayOutputStream compressed=new ByteArrayOutputStream();
            try(DataInputStream input=new DataInputStream(new FileInputStream(file))){
                if(input.readLong()!=0x89504e470d0a1a0aL)throw new AssertionError();
                while(true){
                    int n=input.readInt();
                    byte[] type=input.readNBytes(4),value=input.readNBytes(n);
                    CRC32 crc=new CRC32();crc.update(type);crc.update(value);
                    if((int)crc.getValue()!=input.readInt())throw new AssertionError("CRC");
                    if(new String(type).equals("IHDR")){
                        ByteBuffer bytes=ByteBuffer.wrap(value);
                        if(bytes.getInt()!=w||bytes.getInt()!=h)throw new AssertionError("size");
                    }
                    if(new String(type).equals("IDAT"))compressed.write(value);
                    if(new String(type).equals("IEND"))break;
                }
            }
            try(DataInputStream decoded=new DataInputStream(new InflaterInputStream(new ByteArrayInputStream(compressed.toByteArray())))){
                byte[] row=new byte[1+3*w];
                for(int y=0;y<h;y++){
                    decoded.readFully(row);
                    if(row[0]!=0)throw new AssertionError("filter");
                    for(int x=0;x<w;x++)for(int c=0;c<3;c++)if(row[1+3*x+c]!=(byte)(x/512+y/512))throw new AssertionError("pixel");
                }
                if(decoded.read()!=-1)throw new AssertionError("extra rows");
            }
            System.out.println(w+" x "+h+" RGB pixels and checksums verified");
        } finally {Files.deleteIfExists(file.toPath());}
    }
    public static void main(String[] args)throws Exception{
        verify(8192,6144);
        verify(12000,9000);
    }
}
